"""Warm the data day a running thread is about to read, before the read happens under its row lock (production
2026-12-15).

A running thread's Screen poll settles the clock under the thread row lock, and the live Screen then reads every
candidate's bars. When the clock enters a new data day (the next 9:30 ET open) those reads are cold: about 49 names of
1-minute bars, their as-of daily frames and, for a held name, its split frame, all from the market-data bridge, while
every other request on the thread waits `lock_timeout` and answers 503. Three things warm the day first:

- `warm_tick`, on the API's background loop: for each running thread it projects the clock `AHEAD_S` of wall time ahead
  and, when that lands in another data day, loads that day.
- `warm_for_jump`, called by `POST /threads/{id}/clock` before it takes the thread lock when the request carries a
  `to` (a Jump, and Next open, which is a Jump): the target day is loaded first, so the lock is not held for it.
- `warm_for_lane`, called by `POST /threads/{id}/lanes` before its lock: the new name's day.

All three read the thread's rows by column (never an ORM entity of the thread, so the locked re-read is fresh), take
no thread lock, and commit after every step so no blob row stays uncommitted for a request to wait on. Names are the
ones the live read uses: the lanes, then `plan.screen_names` (the scan's candidates and the plan's universe).
Not covered: a thread idle while the API was down, whose catch-up settle crosses days nobody projected.
"""

import logging
import time
from datetime import date, datetime

import pandas as pd
from ai_trading_common.errors import ProviderError
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_trading.core.calendar import session as trading_session
from ai_trading.db.models import PracticePlan, PracticeThread, ReplayDayList, ReplaySession
from ai_trading.replay import clock as clock_mod
from ai_trading.replay import plan as plan_mod
from ai_trading.replay import positions as positions_mod
from ai_trading.replay import screen as screen_mod
from ai_trading.replay.data import ReplayDayError
from ai_trading.replay.session import Services

log = logging.getLogger(__name__)

AHEAD_S = 600.0  # wall seconds: a cold day takes about a minute, the loop ticks every 30 s
MAX_THREADS = 3  # threads warmed per tick, one data day each
BACKOFF_BASE_S = 30.0  # after a failed load of (symbol, day): 30 s, 60 s, ... capped
BACKOFF_CAP_S = 600.0

_backoff: dict[tuple[str, date], tuple[int, float]] = {}  # (symbol, day) -> (failures, retry not before: monotonic)
_done: set[tuple[str, date, str]] = set()  # (symbol, day, "split" | "asof") loaded: the blobs are permanent
_last_attempt: dict[int, float] = {}  # thread id -> monotonic time of its last warm, so a tick cut rotates


def reset() -> None:
    """Forget every back-off, done mark and attempt (tests)."""
    _backoff.clear()
    _done.clear()
    _last_attempt.clear()


def _ts(value: datetime) -> pd.Timestamp:
    stamp = pd.Timestamp(value)
    return stamp.tz_localize("UTC") if stamp.tzinfo is None else stamp.tz_convert("UTC")


def _backed_off(symbol: str, day: date) -> bool:
    failed = _backoff.get((symbol, day))
    return failed is not None and time.monotonic() < failed[1]


def _failed(symbol: str, day: date, why: object) -> None:
    count = _backoff.get((symbol, day), (0, 0.0))[0] + 1
    delay = min(BACKOFF_BASE_S * 2 ** (count - 1), BACKOFF_CAP_S)
    _backoff[(symbol, day)] = (count, time.monotonic() + delay)
    log.warning("warm-up of %s %s failed (%d in a row), next try in %.0fs: %s", symbol, day, count, delay, why)


# -- what to load -----------------------------------------------------------------------------------------------------


def thread_names(db: Session, thread_id: int) -> tuple[list[str], list[str]]:
    """`(lanes, names)`: the thread's active lanes (a held name also needs its split frame), and every name the live
    read touches (the lanes first, then `plan.screen_names`)."""
    lanes = list(
        db.execute(
            select(ReplaySession.symbol).where(ReplaySession.thread_id == thread_id, ReplaySession.status == "active")
        ).scalars()
    )
    candidates = db.execute(select(ReplayDayList.candidates).where(ReplayDayList.thread_id == thread_id)).scalar()
    universe = db.execute(
        select(PracticePlan.universe).where(PracticePlan.thread_id == thread_id, PracticePlan.status == "active")
    ).scalar()
    screen = plan_mod.screen_names(candidates or [], (universe or {}).get("symbols", []))
    return lanes, list(dict.fromkeys([*lanes, *screen]))


def _pending(svc: Services, symbol: str, day: date, lanes: list[str], names: list[str]) -> bool:
    return not _backed_off(symbol, day) and (
        not svc.history.is_warm(symbol, day)
        or (symbol in lanes and (symbol, day, "split") not in _done)
        or (symbol in names and (symbol, day, "asof") not in _done)
    )


def warm_name(
    db: Session,
    svc: Services,
    symbol: str,
    day: date,
    *,
    first_day: date | None = None,
    asof: bool = False,
    respect_backoff: bool = True,
) -> None:
    """One name's day into the cache, committed after each step: its bars (`day_inputs`), with `first_day` the split
    frame a held name's settle reads, with `asof` the as-of daily frame the live Screen reads. A name without trades
    that day is skipped (the real read raises it); a failure backs the (symbol, day) off and is logged once."""
    if respect_backoff and _backed_off(symbol, day):
        return
    try:
        store = svc.store_factory(db)
        svc.history.day_inputs(store, symbol, day)
        db.commit()  # never wait on a gate or the provider holding uncommitted blob rows
        if first_day is not None:
            positions_mod.split_frame(svc.history, store, symbol, first_day, day)
            db.commit()
            _done.add((symbol, day, "split"))
        if asof:
            with svc.history.loading(symbol):
                screen_mod.asof_frames(svc.history, store, symbol, [day])
            db.commit()
            _done.add((symbol, day, "asof"))
        _backoff.pop((symbol, day), None)
    except ReplayDayError:
        db.rollback()
    except ProviderError as exc:
        db.rollback()
        _failed(symbol, day, exc)
    except Exception as exc:
        db.rollback()
        log.exception("warm-up of %s %s failed", symbol, day)
        _failed(symbol, day, exc)


def _warm_day(db: Session, svc: Services, thread_id: int, day: date, *, respect_backoff: bool) -> int:
    """Warm `day` for the thread's lanes and screen names; the number of names loaded."""
    at = db.execute(select(PracticeThread.clock_at).where(PracticeThread.id == thread_id)).scalar_one_or_none()
    lanes, names = thread_names(db, thread_id)
    db.commit()  # the reads are done: no transaction stays open across the loads
    if at is None:
        return 0
    first = positions_mod.data_day(_ts(at))
    loaded = 0
    for symbol in names:
        if not respect_backoff or _pending(svc, symbol, day, lanes, names):
            warm_name(
                db,
                svc,
                symbol,
                day,
                first_day=first if symbol in lanes else None,
                asof=True,
                respect_backoff=respect_backoff,
            )
            loaded += 1
    return loaded


# -- the entry points -------------------------------------------------------------------------------------------------


def _owned_active(db: Session, user_id: int, thread_id: int) -> datetime | None:
    """The thread's clock when it is hers, active and started, else None (the route's real call then answers)."""
    row = db.execute(
        select(PracticeThread.clock_at).where(
            PracticeThread.id == thread_id,
            PracticeThread.owner_user_id == user_id,
            PracticeThread.status == "active",
        )
    ).first()
    return None if row is None else row[0]


def warm_for_jump(db: Session, svc: Services, user_id: int, thread_id: int, to: datetime) -> int:
    """Before `POST /clock` with a `to`: load the data day of the target, so the move and the live reads that follow it
    run on a warm day. Synchronous: she asked for the Jump, and the thread lock is free while it loads."""
    clock = _owned_active(db, user_id, thread_id)
    if clock is None or pd.Timestamp(to).tzinfo is None:
        return 0
    target = min(_ts(to), clock_mod.horizon(svc.now()))
    if target <= _ts(clock):
        return 0
    return _warm_day(db, svc, thread_id, positions_mod.data_day(target), respect_backoff=False)


def warm_for_lane(db: Session, svc: Services, user_id: int, thread_id: int, symbol: str) -> None:
    """Before `POST /lanes`: the new name's bars for the thread's data day, only for a name the open would accept."""
    clock = _owned_active(db, user_id, thread_id)
    if clock is None:
        return
    lanes, names = thread_names(db, thread_id)
    db.commit()
    if symbol in names:
        warm_name(db, svc, symbol, positions_mod.data_day(_ts(clock)), respect_backoff=False)


def projected_day(thread: PracticeThread, svc: Services) -> date | None:
    """The data day the thread's clock reaches `AHEAD_S` from now (cut at the horizon), when that is not its own day."""
    if not thread.clock_running or thread.clock_at is None or thread.clock_anchor_at is None:
        return None
    clock = _ts(thread.clock_at)
    elapsed = max((_ts(svc.wall()) - _ts(thread.clock_anchor_at)).total_seconds(), 0.0)
    target = min(clock + pd.Timedelta(seconds=(elapsed + AHEAD_S) * thread.clock_speed), clock_mod.horizon(svc.now()))
    day = positions_mod.data_day(target)
    return day if day != positions_mod.data_day(clock) else None


def _seconds_to(thread: PracticeThread, day: date, svc: Services) -> float:
    """Wall seconds until the thread's clock reaches `day`'s regular open."""
    found = trading_session("stock", day)
    assert found is not None and thread.clock_at is not None and thread.clock_anchor_at is not None
    elapsed = max((_ts(svc.wall()) - _ts(thread.clock_anchor_at)).total_seconds(), 0.0)
    return (found.regular_open - _ts(thread.clock_at)).total_seconds() / thread.clock_speed - elapsed


def warm_tick(db: Session, svc: Services) -> int:
    """Warm the projected day of up to `MAX_THREADS` running threads; the number of names it loaded. A thread whose
    day is already warm (or backed off) takes no slot. The threads that need it are taken nearest to their boundary
    first, then the one warmed longest ago, then by id: the same order every tick, and a thread cut now goes first
    next time."""
    threads = db.execute(
        select(PracticeThread)
        .where(
            PracticeThread.status == "active",
            PracticeThread.clock_running.is_(True),
            PracticeThread.clock_at.is_not(None),
            PracticeThread.clock_anchor_at.is_not(None),
        )
        .order_by(PracticeThread.id)
    ).scalars()
    ready = []
    for thread in threads:
        day = projected_day(thread, svc)
        if day is None:
            continue
        lanes, names = thread_names(db, thread.id)
        if any(_pending(svc, symbol, day, lanes, names) for symbol in names):
            ready.append((_seconds_to(thread, day, svc), _last_attempt.get(thread.id, 0.0), thread.id, day))
    db.commit()
    loaded = 0
    for _, _, thread_id, day in sorted(ready)[:MAX_THREADS]:
        _last_attempt[thread_id] = time.monotonic()
        loaded += _warm_day(db, svc, thread_id, day, respect_backoff=True)
    return loaded
