"""The next data day of a running thread is loaded before its clock gets there (`replay/warm.py`).

Production 2026-12-15: the first settle after a thread's clock crossed into a new data day loaded the whole universe's
bars under the thread row lock. These tests count the calls that reach the fake provider.
"""

import logging
import threading
from dataclasses import replace

import pytest
from ai_trading_common.errors import ProviderError
from freestyle_world import at, control, jump, lane, mark, start
from sqlalchemy import event, func, select, text, update
from sqlalchemy.orm import sessionmaker

from ai_trading.api.app import LOCK_TIMEOUT_MS
from ai_trading.db.models import PracticeThread, ReplayBlob
from ai_trading.replay import clock as clock_mod
from ai_trading.replay import data as data_mod
from ai_trading.replay import positions as positions_mod
from ai_trading.replay import screen as screen_mod
from ai_trading.replay import session as session_mod
from ai_trading.replay import warm
from ai_trading.replay.cache import DbBlobStore


@pytest.fixture(autouse=True)
def fresh_warm_state():
    warm.reset()
    yield
    warm.reset()


def make_running(db_session, user_id, svc, *, held: bool = True, clock: str = "09:21") -> PracticeThread:
    """A thread running at 1x with its clock at `clock` Tuesday (before the open) and an anchor 12 minutes old, so a
    settle crosses into Tuesday. With `held` it holds GAPPER."""
    thread = start(db_session, user_id, svc)
    if held:
        gapper = lane(db_session, user_id, svc, thread, "GAPPER")
        mark(db_session, user_id, svc, gapper, "long_entry", shares=100)
    jump(db_session, user_id, svc, thread, at(1, clock))
    control(db_session, user_id, svc, thread, running=True)
    anchor = PracticeThread.clock_anchor_at - text("interval '12 minutes'")
    db_session.execute(update(PracticeThread).where(PracticeThread.id == thread.id).values(clock_anchor_at=anchor))
    db_session.commit()
    return thread


def go_cold(db_session, svc, world) -> None:
    """Drop every blob and decoded day: the next load goes to the provider."""
    svc.store_factory(db_session).blobs.clear()
    svc.history._lru.clear()
    world.calls.clear()


@pytest.fixture
def running(db_session, user_id, svc, world):
    """A thread holding GAPPER that a settle moves into Tuesday; the world is cold."""
    thread = make_running(db_session, user_id, svc)
    go_cold(db_session, svc, world)
    return thread


def test_a_settle_that_crosses_into_the_next_day_loads_nothing_after_one_warm_tick(
    db_session, svc, world, running
) -> None:
    assert warm.warm_tick(db_session, svc) == 3  # GAPPER (held), SPLITTER and FLAT, from the plan's universe
    warmed = len(world.calls)
    assert warmed > 0

    session_mod.settle_thread(db_session, svc, running.id)

    db_session.refresh(running)
    assert clock_mod.positions_mod.data_day(clock_mod._ts(running.clock_at)).isoformat() == "2026-09-29"
    assert len(world.calls) == warmed, world.calls[warmed:]  # the crossing settle asked the provider for nothing
    assert warm.warm_tick(db_session, svc) == 0  # nothing left to warm: the clock is in the day


def test_without_the_warm_tick_the_same_settle_loads_the_day_under_the_lock(db_session, svc, world, running) -> None:
    """The control for the test above: it fails only because the warm-up ran."""
    session_mod.settle_thread(db_session, svc, running.id)
    assert len(world.calls) > 0


def test_a_tick_leaves_a_thread_alone_that_stays_in_its_day(db_session, user_id, svc, world) -> None:
    thread = start(db_session, user_id, svc)
    control(db_session, user_id, svc, thread, running=True)
    assert warm.projected_day(db_session.get(PracticeThread, thread.id), svc) is None
    assert warm.warm_tick(db_session, svc) == 0 and world.calls == []


def test_two_warmers_of_one_name_fetch_it_once_and_do_not_wait_on_each_other(db_engine, db_session, svc, world) -> None:
    svc = replace(svc, store_factory=DbBlobStore)  # the real blob table, one session per warmer
    day = at(1, "10:00").date()
    slow = world.bars

    def bars(*args, **kwargs):
        threading.Event().wait(0.4)  # the provider takes a while: both warmers are inside at once
        return slow(*args, **kwargs)

    world.bars = bars
    factory = sessionmaker(db_engine, expire_on_commit=False)
    done = []

    def warm_one() -> None:
        with factory() as db:
            warm.warm_name(db, svc, "GAPPER", day)
        done.append(1)

    warmers = [threading.Thread(target=warm_one) for _ in range(2)]
    for warmer in warmers:
        warmer.start()
    for warmer in warmers:
        warmer.join(30)

    assert len(done) == 2, "a warmer is still waiting"
    assert len([c for c in world.calls if c[:2] == ("GAPPER", "1m")]) == 1
    keys = db_session.execute(select(ReplayBlob.kind, ReplayBlob.symbol, ReplayBlob.day, ReplayBlob.part)).all()
    assert len(keys) == len(set(keys)) and db_session.scalar(select(func.count()).select_from(ReplayBlob)) > 0


def test_the_warmer_never_takes_the_thread_lock(db_engine, db_session, svc, running) -> None:
    statements: list[str] = []
    event.listen(db_engine, "before_cursor_execute", lambda conn, cur, stmt, *rest: statements.append(stmt))
    holder = sessionmaker(db_engine)()
    holder.execute(select(PracticeThread.id).where(PracticeThread.id == running.id).with_for_update())  # held now
    db_session.commit()
    statements.clear()  # from here on only the warmer runs
    finished: list[int] = []
    warmer = threading.Thread(target=lambda: finished.append(warm.warm_tick(sessionmaker(db_engine)(), svc)))
    try:
        warmer.start()
        warmer.join(20)
        assert finished == [3], "the warmer waited on the thread row"
    finally:
        holder.rollback()
        holder.close()
    assert statements and not [s for s in statements if "FOR UPDATE" in s]


def test_the_warm_set_is_the_set_the_live_read_loads(db_session, svc, world, running) -> None:
    """Lanes, then the scan's candidates and the plan's universe (`plan.screen_names`), each with its as-of frame."""
    lanes, names = warm.thread_names(db_session, running.id)
    assert lanes == ["GAPPER"] and set(names) == {"GAPPER", "SPLITTER", "FLAT"}
    warm.warm_tick(db_session, svc)
    day = at(1, "10:00").date()
    world.calls.clear()
    for symbol in names:
        assert screen_mod.asof_frames(svc.history, svc.store_factory(db_session), symbol, [day])[day] is not None
        svc.history.day_inputs(svc.store_factory(db_session), symbol, day)
    assert world.calls == []  # the Screen's live read of Tuesday's names asks the provider for nothing


def test_a_failing_provider_is_not_asked_again_until_its_back_off_ends(
    db_session, svc, world, running, monkeypatch, caplog
) -> None:
    monkeypatch.setattr(warm.log, "disabled", False)  # the migrations' `fileConfig` disables loggers made before it
    clock = [1000.0]
    monkeypatch.setattr(warm.time, "monotonic", lambda: clock[0])
    real = world.bars

    def down(symbol, *args, **kwargs):
        if symbol == "FLAT":
            raise ProviderError("bridge", "down")
        return real(symbol, *args, **kwargs)

    world.bars = down
    day = at(1, "10:00").date()
    caplog.set_level(logging.WARNING, logger=warm.log.name)

    def flat_attempts() -> int:
        return len([c for c in world.calls if c[0] == "FLAT"])

    delays = []
    for step in range(1, 9):
        warm.warm_name(db_session, svc, "FLAT", day)
        before = flat_attempts()
        warm.warm_name(db_session, svc, "FLAT", day)  # inside the back-off: not asked
        assert flat_attempts() == before
        failures, retry_at = warm._backoff[("FLAT", day)]
        delays.append(retry_at - clock[0])
        clock[0] = retry_at + 0.1
        assert failures == step
    assert delays[:4] == [30.0, 60.0, 120.0, 240.0] and delays[-1] == warm.BACKOFF_CAP_S == 600.0
    messages = [r.getMessage() for r in caplog.records if r.name == warm.log.name]
    assert len(messages) == 8 and "next try in 30s" in messages[0]  # one line per step, none for the skipped tries


def test_a_thread_whose_day_is_warm_takes_no_slot_and_the_nearest_boundary_goes_first(
    db_session, user_id, svc, world, monkeypatch
) -> None:
    monkeypatch.setattr(warm, "MAX_THREADS", 1)
    make_running(db_session, user_id, svc, held=False, clock="09:19")  # the farther boundary
    near = make_running(db_session, user_id, svc, held=False, clock="09:25")
    go_cold(db_session, svc, world)

    assert warm.warm_tick(db_session, svc) == 3
    assert set(warm._last_attempt) == {near.id}  # the nearer boundary took the one slot
    assert warm.warm_tick(db_session, svc) == 0  # `far` shares the names the first tick warmed: it takes no slot
    assert set(warm._last_attempt) == {near.id}


def test_the_tick_cut_rotates_among_threads_with_the_same_boundary(
    db_session, user_id, svc, world, monkeypatch
) -> None:
    monkeypatch.setattr(warm, "MAX_THREADS", 2)
    monkeypatch.setattr(warm, "_seconds_to", lambda thread, day, svc: 100.0)
    monkeypatch.setattr(warm, "_pending", lambda *args: True)
    seen: list[int] = []
    monkeypatch.setattr(warm, "_warm_day", lambda db, svc, thread_id, day, **kw: seen.append(thread_id) or 0)
    ids = [make_running(db_session, user_id, svc, held=False).id for _ in range(3)]
    clock = [1.0]
    monkeypatch.setattr(warm.time, "monotonic", lambda: clock[0])

    for _ in range(3):
        clock[0] += 30
        warm.warm_tick(db_session, svc)

    a, b, c = sorted(ids)
    assert seen == [a, b, c, a, b, a]  # the thread cut last time goes first next time: nobody starves


def test_each_name_is_committed_before_the_next_is_loaded(db_engine, db_session, svc, world, running) -> None:
    """Another session sees the blobs of the names already warmed while the provider is still loading a later one."""
    svc = replace(svc, store_factory=DbBlobStore)
    svc.history._lru.clear()
    world.calls.clear()
    reader = sessionmaker(db_engine)()
    seen: dict[str, int] = {}
    real = world.bars

    def spy(symbol, *args, **kwargs):
        seen.setdefault(
            symbol, reader.scalar(select(func.count()).select_from(ReplayBlob).where(ReplayBlob.symbol == "GAPPER"))
        )
        reader.rollback()
        return real(symbol, *args, **kwargs)

    world.bars = spy
    factory = sessionmaker(db_engine, expire_on_commit=False)
    with factory() as warmer:
        warm.warm_tick(warmer, svc)
    reader.close()

    assert seen["GAPPER"] == 0 and seen["SPLITTER"] > 0, seen  # GAPPER's rows were committed before SPLITTER was asked


def test_the_gate_wait_is_shorter_than_the_lock_timeout() -> None:
    """A request can wait on a gate while it holds the thread row lock: the wait must end before a lock timeout does."""
    assert data_mod.GATE_WAIT_S * 1000 < LOCK_TIMEOUT_MS


def test_the_gate_is_released_when_a_load_raises_and_a_wait_is_bounded(svc, monkeypatch, caplog) -> None:
    history = svc.history
    monkeypatch.setattr(data_mod, "GATE_WAIT_S", 0.3)
    monkeypatch.setattr(data_mod.log, "disabled", False)
    caplog.set_level(logging.WARNING, logger=data_mod.log.name)

    with pytest.raises(RuntimeError), history.loading("X"):
        raise RuntimeError("provider blew up")
    with history.loading("X"):  # the failed loader let go: no wait, no warning
        pass
    assert not caplog.records

    holder_in, release = threading.Event(), threading.Event()

    def hold() -> None:
        with history.loading("X"):
            holder_in.set()
            release.wait(10)

    holder = threading.Thread(target=hold)
    holder.start()
    holder_in.wait(5)
    with history.loading("X"):  # a stuck loader: this one waits GATE_WAIT_S, says so and goes on
        pass
    release.set()
    holder.join(5)
    assert [r.getMessage() for r in caplog.records] == ["cold load of X waited 0s for another loader: loading it again"]


def test_two_split_frame_loaders_of_one_name_ask_the_provider_once(db_session, svc, world) -> None:
    store = svc.store_factory(db_session)
    slow = world.bars

    def bars(*args, **kwargs):
        threading.Event().wait(0.3)
        return slow(*args, **kwargs)

    world.bars = bars
    first, last = at(0, "10:00").date(), at(1, "10:00").date()
    workers = [
        threading.Thread(target=positions_mod.split_frame, args=(svc.history, store, "GAPPER", first, last))
        for _ in range(2)
    ]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join(30)
    assert len([c for c in world.calls if c == ("GAPPER", "1d", "split")]) == 1


def test_warmers_loading_overlapping_names_in_opposite_orders_do_not_wait_on_each_other(db_engine, svc, world) -> None:
    """A loader holds one name's gate at a time, so two that want X then Y and Y then X cannot wait in a ring."""
    svc = replace(svc, store_factory=DbBlobStore)
    slow = world.bars

    def bars(*args, **kwargs):
        threading.Event().wait(0.2)
        return slow(*args, **kwargs)

    world.bars = bars
    factory = sessionmaker(db_engine, expire_on_commit=False)
    day = at(1, "10:00").date()
    finished: list[str] = []

    def warm_all(order: tuple[str, ...], tag: str) -> None:
        with factory() as db:
            for symbol in order:
                warm.warm_name(db, svc, symbol, day, first_day=at(0, "10:00").date(), asof=True)
        finished.append(tag)

    ab = threading.Thread(target=warm_all, args=(("GAPPER", "FLAT"), "ab"))
    ba = threading.Thread(target=warm_all, args=(("FLAT", "GAPPER"), "ba"))
    ab.start()
    ba.start()
    ab.join(60)
    ba.join(60)

    assert sorted(finished) == ["ab", "ba"], "a warmer is stuck"
    for symbol in ("GAPPER", "FLAT"):
        assert len([c for c in world.calls if c[:2] == (symbol, "1m")]) == 1
