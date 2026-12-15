"""Warm the next data day of a running thread before its clock gets there (production 2026-12-15).

A running thread's clock crosses into a new data day (the next 9:30 ET open) at some request's settle, and the settle
runs under the thread's row lock. If the day is cold, that request loads about 49 names of 1-minute bars (and, for a
held name, its split frame) from the market-data bridge while every other request on the thread waits `lock_timeout`
and answers 503. `warm_tick` runs on the API's background loop: for each running thread it projects the clock
`AHEAD_S` of wall time ahead, and when the projection lands in a data day that is not warm it loads that day for the
thread's lanes and its plan's universe into the blob cache and the process's LRU.

It takes no thread lock (it only SELECTs), uses the loop's own session and commits after every name, so its blob rows
are never left uncommitted for a request to wait on. The work is bounded per tick (`MAX_THREADS` threads, one day
each) and a name that is warm costs one dict lookup. Not covered: a thread nobody read for hours, whose catch-up settle
crosses days the warmer never projected; that settle still loads cold days under the lock.
"""

import logging
from datetime import date, datetime

import pandas as pd
from ai_trading_common.errors import ProviderError
from sqlalchemy import select
from sqlalchemy.orm import Session

from ai_trading.db.models import PracticePlan, PracticeThread, ReplaySession
from ai_trading.replay import clock as clock_mod
from ai_trading.replay import positions as positions_mod
from ai_trading.replay.data import ReplayDayError
from ai_trading.replay.session import Services

log = logging.getLogger(__name__)

AHEAD_S = 600.0  # wall seconds: a cold day takes about a minute, the loop ticks every 30 s
MAX_THREADS = 3  # threads warmed per tick, one data day each


def _ts(value: datetime) -> pd.Timestamp:
    stamp = pd.Timestamp(value)
    return stamp.tz_localize("UTC") if stamp.tzinfo is None else stamp.tz_convert("UTC")


def projected_day(thread: PracticeThread, svc: Services) -> date | None:
    """The data day the thread's clock reaches `AHEAD_S` from now (cut at the horizon), when that is not its own day."""
    if not thread.clock_running or thread.clock_at is None or thread.clock_anchor_at is None:
        return None
    clock = _ts(thread.clock_at)
    elapsed = max((_ts(svc.wall()) - _ts(thread.clock_anchor_at)).total_seconds(), 0.0)
    target = min(clock + pd.Timedelta(seconds=(elapsed + AHEAD_S) * thread.clock_speed), clock_mod.horizon(svc.now()))
    day = positions_mod.data_day(target)
    return day if day != positions_mod.data_day(clock) else None


def warm_name(db: Session, svc: Services, symbol: str, day: date, *, first_day: date | None = None) -> None:
    """One name's day into the cache, committed at once. With `first_day` also the split frame the settle reads for a
    name the thread holds. A name without trades that day, or a provider outage, is skipped: the real read raises it."""
    try:
        store = svc.store_factory(db)
        svc.history.day_inputs(store, symbol, day)
        if first_day is not None:
            positions_mod.split_frame(svc.history, store, symbol, first_day, day)
    except ReplayDayError:
        pass
    except ProviderError as exc:
        log.warning("warm-up of %s %s: provider unavailable: %s", symbol, day, exc)
    except Exception:
        log.exception("warm-up of %s %s failed", symbol, day)
    finally:
        db.commit()  # never leave a blob row uncommitted: a request that wants the same key would wait on it


def warm_tick(db: Session, svc: Services) -> int:
    """Warm the projected day of up to `MAX_THREADS` running threads; the number of names it had to load. The
    sessions's thread rows are read, never locked."""
    threads = db.execute(
        select(PracticeThread).where(
            PracticeThread.status == "active",
            PracticeThread.clock_running.is_(True),
            PracticeThread.clock_at.is_not(None),
            PracticeThread.clock_anchor_at.is_not(None),
        )
    ).scalars()
    jobs = [(t, d) for t in threads if (d := projected_day(t, svc)) is not None][:MAX_THREADS]
    loaded = 0
    for thread, day in jobs:
        first = positions_mod.data_day(_ts(thread.clock_at))
        lanes = list(
            db.execute(
                select(ReplaySession.symbol).where(
                    ReplaySession.thread_id == thread.id, ReplaySession.status == "active"
                )
            ).scalars()
        )
        universe = db.execute(
            select(PracticePlan.universe["symbols"]).where(
                PracticePlan.thread_id == thread.id, PracticePlan.status == "active"
            )
        ).scalar_one_or_none()
        db.commit()  # the reads above are done: no transaction stays open across the loads
        for symbol in dict.fromkeys([*lanes, *(universe or [])]):
            held = symbol in lanes
            if svc.history.is_warm(symbol, day) and not held:
                continue
            warm_name(db, svc, symbol, day, first_day=first if held else None)
            loaded += 1
    return loaded
