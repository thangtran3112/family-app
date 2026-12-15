"""The next data day of a running thread is loaded before its clock gets there (`replay/warm.py`).

Production 2026-12-15: the first settle after a thread's clock crossed into a new data day loaded the whole universe's
bars under the thread row lock. These tests count the calls that reach the fake provider.
"""

import threading
from dataclasses import replace

import pytest
from freestyle_world import at, control, jump, lane, mark, start
from sqlalchemy import event, func, select, text, update
from sqlalchemy.orm import sessionmaker

from ai_trading.db.models import PracticeThread, ReplayBlob
from ai_trading.replay import clock as clock_mod
from ai_trading.replay import session as session_mod
from ai_trading.replay import warm
from ai_trading.replay.cache import DbBlobStore


@pytest.fixture
def running(db_session, user_id, svc, world):
    """A thread holding GAPPER, running at 1x with its clock 9 minutes before Tuesday's open and an anchor 12 minutes
    old, so a settle crosses into Tuesday. Every blob and decoded day is dropped: the world is cold."""
    thread = start(db_session, user_id, svc)
    gapper = lane(db_session, user_id, svc, thread, "GAPPER")
    mark(db_session, user_id, svc, gapper, "long_entry", shares=100)
    jump(db_session, user_id, svc, thread, at(1, "09:21"))
    control(db_session, user_id, svc, thread, running=True)
    anchor = PracticeThread.clock_anchor_at - text("interval '12 minutes'")
    db_session.execute(update(PracticeThread).where(PracticeThread.id == thread.id).values(clock_anchor_at=anchor))
    db_session.commit()
    svc.store_factory(db_session).blobs.clear()
    svc.history._lru.clear()
    world.calls.clear()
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
