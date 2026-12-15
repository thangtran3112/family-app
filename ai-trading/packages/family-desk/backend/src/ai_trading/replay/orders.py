"""Practice working orders: a limit, stop or stop-limit entry that waits on the tape. Pure: no database, no clock.

A market entry never waits: it fills at the last print (`session.place_mark`). The three types here fill only on a LATER
one-minute bar, so a fill is always something the tape proved after the order was placed. `first_fill` reads only bars
that OPEN at or after the placement (`placed_at`) and CLOSE in `(since, target]`: the bar an order was placed inside is
never read, because its prints before the placement cannot fill it. `since` is the clock's own forward-only mark, so a
clock that stopped mid-bar still reads that bar once it is past.

Fill rules (OHLC of one-minute bars; a buy is a Buy fill and a sell a Sell fill, whatever the name's position is when
the order fills: the session nets it against the position, `session._place`):

- limit: a buy fills at the first bar whose low reaches the limit, at the limit, or at the bar's open when it opened
  through it. A sell mirrors it with the high.
- stop: a buy stop fills at the first bar whose high reaches the trigger, at the trigger, or at the open when the bar
  gapped past it. A sell stop mirrors it with the low.
- stop-limit: the stop leg triggers as above. If the limit still accepts the trigger price (a buy limit at or above
  it), the order fills on that bar at the trigger price. Otherwise it becomes a plain limit that is read from the NEXT
  bar on, because one bar does not say whether the price came back before or after the trigger.

Orders live across days (ADR-0025): `first_fill_across` reads a span of data days, a Day order expires at the extended
close of the session it was placed in (`day_expiry`), and a closing order is reduce-only (`reduce_shares`).

A fill is stamped at the close of its bar and priced in whole cents. A limit or stop price is itself whole cents
(`check_new` refuses a fraction of a cent), so rounding a print can never carry a limit fill past its limit. There is
no spread, slippage or fees. Bracket (a stop and a target that cancel each other) is not simulated; the Desk offers no
way to place one.
"""

import math
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

import pandas as pd

from ai_trading.core.calendar import ET, next_session, previous_session
from ai_trading.core.calendar import session as trading_session
from ai_trading.replay.journal import CENT, fill_price

MINUTE = pd.Timedelta(minutes=1)

WORKING_TYPES = ("limit", "stop", "stop_limit")


class OrderProblem(Exception):
    """A rejected order with a plain sentence; the caller turns it into a `ReplayProblem`."""

    def __init__(self, message: str, path: str = "kind") -> None:
        super().__init__(message)
        self.message, self.path = message, path


@dataclass(frozen=True)
class Fill:
    at: pd.Timestamp  # the close of the bar that proved it
    price: float  # whole cents


def _positive(value: Any, path: str, label: str) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float) or not (math.isfinite(value) and value > 0):
        raise OrderProblem(f"{label} must be a number above 0", path=path)
    if Decimal(repr(float(value))) % CENT:  # a fill is whole cents (D-033): a sub-cent limit would round past itself
        raise OrderProblem(f"{label} must be in whole cents", path=path)
    return float(value)


def check_new(*, side: str, type_: str, limit: Any, trigger: Any, last: float) -> tuple[float | None, float | None]:
    """The limit and the trigger an order of this type needs (and only those), checked against the last price.
    Returns `(limit, trigger)`; raises `OrderProblem`. A stop sits beyond the last price, in the direction a buy
    rises or a sell falls; a limit may be on either side (a limit through the market is marketable: the caller fills
    it at once at the last price)."""
    if type_ not in WORKING_TYPES:
        raise OrderProblem("Choose limit, stop or stop-limit", path="orderType")
    wants_limit, wants_trigger = type_ in ("limit", "stop_limit"), type_ in ("stop", "stop_limit")
    if (limit is not None) != wants_limit:
        raise OrderProblem(
            "Enter a limit price" if wants_limit else "This order type takes no limit price", path="limitPrice"
        )
    if (trigger is not None) != wants_trigger:
        raise OrderProblem(
            "Enter a stop price" if wants_trigger else "This order type takes no stop price", path="stopPrice"
        )
    limit = None if limit is None else _positive(limit, "limitPrice", "Limit price")
    trigger = None if trigger is None else _positive(trigger, "stopPrice", "Stop price")
    if trigger is not None:
        if side == "long" and trigger <= last:
            raise OrderProblem("A buy stop goes above the last price", path="stopPrice")
        if side == "short" and trigger >= last:
            raise OrderProblem("A sell stop goes below the last price", path="stopPrice")
    return limit, trigger


def marketable(side: str, type_: str, limit: float | None, last: float) -> bool:
    """A limit that already accepts the last price fills now, at the last price (never worse than its limit)."""
    if type_ != "limit" or limit is None:
        return False
    return limit >= last if side == "long" else limit <= last


def _first(bars: pd.DataFrame, hit: pd.Series) -> pd.Series | None:
    found = bars[hit]
    return None if found.empty else found.iloc[0]


def _limit_leg(side: str, limit: float, bars: pd.DataFrame) -> Fill | None:
    buy = side == "long"
    bar = _first(bars, bars["low"] <= limit if buy else bars["high"] >= limit)
    if bar is None:
        return None
    open_ = float(bar["open"])
    price = min(limit, open_) if buy else max(limit, open_)
    return Fill(bar.name + MINUTE, fill_price(price))


def first_fill(
    *,
    side: str,
    type_: str,
    limit: float | None,
    trigger: float | None,
    triggered_at: pd.Timestamp | None,
    bars_1m: pd.DataFrame,
    since: pd.Timestamp,
    target: pd.Timestamp,
    placed_at: pd.Timestamp | None = None,
) -> tuple[Fill | None, pd.Timestamp | None]:
    """`(the fill, the stop-limit trigger time)` over the bars that open at or after `placed_at` (default `since`) and
    close in `(since, target]`. The second value is the time the stop leg triggered (kept once known, so a later call
    reads only the limit leg); None for the other types. `bars_1m` is indexed by bar open (UTC) with
    open/high/low/close; later bars are never read."""
    closes = bars_1m.index + MINUTE
    opened_from = since if placed_at is None else placed_at
    window = bars_1m[(bars_1m.index >= opened_from) & (closes > since) & (closes <= target)].sort_index()
    buy = side == "long"
    if window.empty:
        return None, triggered_at
    if type_ == "limit":
        assert limit is not None
        return _limit_leg(side, limit, window), None
    assert trigger is not None
    if type_ == "stop":
        bar = _first(window, window["high"] >= trigger if buy else window["low"] <= trigger)
        if bar is None:
            return None, None
        open_ = float(bar["open"])
        price = max(trigger, open_) if buy else min(trigger, open_)
        return Fill(bar.name + MINUTE, fill_price(price)), None
    assert limit is not None  # stop-limit
    if triggered_at is not None:  # the stop leg fired on an earlier call: only the limit leg is left
        return _limit_leg(side, limit, window[window.index + MINUTE > triggered_at]), triggered_at
    bar = _first(window, window["high"] >= trigger if buy else window["low"] <= trigger)
    if bar is None:
        return None, None
    open_ = float(bar["open"])
    at_trigger = max(trigger, open_) if buy else min(trigger, open_)
    fired = bar.name + MINUTE
    if (limit >= at_trigger) if buy else (limit <= at_trigger):  # the limit accepts the trigger price: filled there
        return Fill(fired, fill_price(at_trigger)), fired
    return _limit_leg(side, limit, window[window.index + MINUTE > fired]), fired


# -- orders across days (ADR-0025) -----------------------------------------------------------------------------------

CHUNK_SESSIONS = 10  # one day's inputs carry its 10 prior sessions of minutes: this many sessions are one read


def day_expiry(placed_at: pd.Timestamp) -> pd.Timestamp:
    """When a Day order placed at `placed_at` expires: the extended close (20:00 ET) of the session it was placed in; an
    order placed before the session's extended open, overnight, on a weekend or a holiday belongs to the next session
    that opens. It is the market's rule, shown on the ticket, not a practice rule."""
    local = placed_at.tz_convert(ET).date()
    found = trading_session("stock", local)
    if found is None or placed_at >= found.extended_close:
        found = trading_session("stock", next_session("stock", local))
    assert found is not None
    return found.extended_close


def reduce_shares(order_shares: int, order_side: str, held_side: str | None, held_shares: int) -> int:
    """How many shares a reduce-only order may fill now: `min(order, position)` against the position it reduces, and 0
    when the position is gone (or is on the order's own side, so the order would no longer reduce anything)."""
    if held_side is None or held_side == order_side:
        return 0
    return min(order_shares, held_shares)


def _sessions(first: date, last: date) -> list[date]:
    days: list[date] = []
    day = first
    while day <= last:
        if trading_session("stock", day) is not None:
            days.append(day)
        day = next_session("stock", day)
    return days


def chunk_ends(since: pd.Timestamp, target: pd.Timestamp) -> list[date]:
    """The last session of each `CHUNK_SESSIONS`-session chunk that covers the bars closing in `(since, target]`, oldest
    first. `DayInputs.bars_1m` of a chunk's last session holds the whole chunk (it carries 10 prior sessions)."""
    if target <= since:
        return []
    local = since.tz_convert(ET).date()
    first = trading_session("stock", local)
    start = first.day if first is not None else next_session("stock", local)
    last = previous_session("stock", (target.tz_convert(ET) + pd.Timedelta(days=1)).date())
    days = _sessions(start, max(last, start))
    return [days[at : at + CHUNK_SESSIONS][-1] for at in range(0, len(days), CHUNK_SESSIONS)]


def first_fill_across(
    *,
    side: str,
    type_: str,
    limit: float | None,
    trigger: float | None,
    triggered_at: pd.Timestamp | None,
    minutes_of: Callable[[date], pd.DataFrame],
    since: pd.Timestamp,
    target: pd.Timestamp,
    placed_at: pd.Timestamp | None = None,
) -> tuple[Fill | None, pd.Timestamp | None]:
    """`first_fill` over bars that open at or after `placed_at` and close in `(since, target]`, however many data days
    that spans. `minutes_of(day)` is the one-minute frame of a data day with its lookback sessions
    (`DayInputs.bars_1m`); the span is read in chunks of `CHUNK_SESSIONS` sessions, one read each, and the first fill
    wins (a stop-limit whose stop fired in one chunk carries its trigger time to the next, so only its limit leg is
    left). A gap fills at the open of the first bar
    after it (`first_fill`), so a stop crossed overnight fills at the next session's open, not at the stop.
    ponytail: no daily-range prefilter; a chunk is one vectorised pass over its frame, and a frame is read once."""
    fired = triggered_at
    for end_day in chunk_ends(since, target):
        end = trading_session("stock", end_day)
        assert end is not None
        fill, fired = first_fill(
            side=side,
            type_=type_,
            limit=limit,
            trigger=trigger,
            triggered_at=fired,
            bars_1m=minutes_of(end_day),
            since=since,
            target=min(target, end.extended_close),
            placed_at=placed_at,
        )
        if fill is not None:
            return fill, fired
    return None, fired
