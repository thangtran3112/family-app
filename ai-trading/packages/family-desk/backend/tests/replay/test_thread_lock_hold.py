"""The thread's row lock covers the short write path only, never a slow data load (production 2026-12-15).

A running thread's Screen read took the thread row `FOR UPDATE` to settle the clock and kept it, in the same
transaction, while it loaded a cold data day from the market-data bridge. Every other request on the thread waited
`lock_timeout` for it and answered 503 "The Desk is busy", so the page looked frozen. These tests run real per-request
sessions on an engine with a short `lock_timeout` (the shared `client` fixture hands every request one session, which
can never contend) and a history whose first cold day load blocks.
"""

import logging
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from typing import Any

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from freestyle_world import at, bend, control, lane, mark, order, start
from sqlalchemy import select

from ai_trading.api.app import app
from ai_trading.api.auth import IDENTITY_HEADER
from ai_trading.api.replay import get_services
from ai_trading.db import lockwatch
from ai_trading.db.engine import make_engine, make_session_factory
from ai_trading.db.models import PracticeMark

LOCK_TIMEOUT_MS = 3000
BASE = "/api/desk/replay"
HEADERS = {IDENTITY_HEADER: "owner@example.com"}


class SlowFirstLoad:
    """Wraps `history.day_inputs`: after `arm()` the first call (a cold day) blocks for `hold` seconds or until
    `release`; every other call is the real one."""

    def __init__(self, history) -> None:
        self._real = history.day_inputs
        self._history = history
        self.entered = threading.Event()
        self.release = threading.Event()
        self._armed = False
        self._hold = 30.0
        self._guard = threading.Lock()
        history.day_inputs = self

    def arm(self, hold: float = 30.0) -> None:
        self._history._lru.clear()  # the next reader finds the day cold, as after a crossing into a new data day
        self.entered.clear()
        self.release.clear()
        self._hold, self._armed = hold, True

    def __call__(self, store, symbol, day):
        with self._guard:
            slow, self._armed = self._armed, False
        if slow:
            self.entered.set()
            self.release.wait(self._hold)
        return self._real(store, symbol, day)


@pytest.fixture
def live(db_engine, db_session, svc, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    """The real `get_session` on `app.state.session_factory`, as in production, with a short `lock_timeout`."""
    monkeypatch.delenv("DESK_RUNTIME_DATABASE_URL", raising=False)
    engine = make_engine(db_engine.url.render_as_string(hide_password=False), lock_timeout_ms=LOCK_TIMEOUT_MS)
    app.state.session_factory = make_session_factory(engine)
    app.dependency_overrides[get_services] = lambda: svc
    try:
        with TestClient(app) as client:
            yield client
    finally:
        app.dependency_overrides.clear()
        del app.state.session_factory
        engine.dispose()


def _in_thread(fn: Callable[[], Any], out: dict[str, Any], key: str) -> threading.Thread:
    def run() -> None:
        started = time.monotonic()
        out[key] = (fn(), time.monotonic() - started)

    thread = threading.Thread(target=run)
    thread.start()
    return thread


def test_a_slow_screen_read_does_not_hold_the_thread_against_the_next_request(live, db_session, user_id, svc) -> None:
    thread = start(db_session, user_id, svc)
    gapper = lane(db_session, user_id, svc, thread, "GAPPER")
    mark(db_session, user_id, svc, gapper, "long_entry", shares=100)  # a held name: the Screen prices it at T
    control(db_session, user_id, svc, thread, running=True)
    db_session.commit()
    slow = SlowFirstLoad(svc.history)
    slow.arm()
    answers: dict[str, Any] = {}

    reader = _in_thread(lambda: live.get(f"{BASE}/threads/{thread.id}/screen", headers=HEADERS), answers, "screen")
    try:
        assert slow.entered.wait(10), "the Screen read never reached its data load"
        started = time.monotonic()
        clock = live.get(f"{BASE}/threads/{thread.id}/clock", headers=HEADERS)
        opened = live.post(f"{BASE}/threads/{thread.id}/lanes", json={"symbol": "FLAT"}, headers=HEADERS)
        sped = live.post(f"{BASE}/threads/{thread.id}/clock", json={"speed": 2}, headers=HEADERS)
        waited = time.monotonic() - started
        assert reader.is_alive(), "the Screen read finished before the others ran: nothing was contended"
    finally:
        slow.release.set()
        reader.join(30)

    assert (clock.status_code, opened.status_code, sped.status_code) == (200, 200, 200), (
        clock.text,
        opened.text,
        sped.text,
    )
    assert waited < LOCK_TIMEOUT_MS / 1000 / 2, f"the next requests waited {waited:.1f}s on the Screen read"
    assert answers["screen"][0].status_code == 200 and sped.json()["speed"] == 2


def test_two_writers_of_one_thread_still_serialise(live, db_session, user_id, svc, world) -> None:
    """Two Jumps at once, the first slow inside its lock: the second waits for it, finds the clock where the first put
    it and is refused as a rewind; the resting order filled once, at the first Jump."""
    bend(world, "FLAT", 1, "10:00", None, open=40.0, high=40.0, low=40.0, close=40.0)  # Tuesday trades at 40
    thread = start(db_session, user_id, svc)
    flat = lane(db_session, user_id, svc, thread, "FLAT")
    order(db_session, user_id, svc, flat, "buy", "limit", limitPrice=45.0, timeInForce="gtc")
    db_session.commit()
    slow = SlowFirstLoad(svc.history)
    slow.arm(hold=1.5)
    answers: dict[str, Any] = {}
    path = f"{BASE}/threads/{thread.id}/clock"

    first = _in_thread(
        lambda: live.post(path, json={"to": at(1, "13:00").isoformat()}, headers=HEADERS), answers, "first"
    )
    assert slow.entered.wait(10), "the first Jump never reached its data load"
    second = _in_thread(
        lambda: live.post(path, json={"to": at(1, "12:00").isoformat()}, headers=HEADERS), answers, "second"
    )
    first.join(30)
    second.join(30)

    assert answers["first"][0].status_code == 200, answers["first"][0].text
    assert answers["second"][0].status_code == 422 and "Time only moves forward" in answers["second"][0].text
    assert answers["second"][1] > 1.0  # it waited for the first one's lock rather than racing it
    db_session.expire_all()
    assert pd.Timestamp(db_session.get(type(thread), thread.id).clock_at) == at(1, "13:00")
    entries = db_session.execute(select(PracticeMark).where(PracticeMark.session_id == flat.id)).scalars().all()
    assert [m.kind for m in entries] == ["long_entry"]  # one fill, never two


def test_a_request_that_holds_the_thread_lock_too_long_is_named_in_the_log(
    live, db_session, user_id, svc, world, caplog, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(lockwatch, "SLOW_LOCK_S", 0.5)
    monkeypatch.setattr(lockwatch.log, "disabled", False)  # the migrations' `fileConfig` (db_engine) disables loggers
    bend(world, "FLAT", 1, "10:00", None, open=40.0, high=40.0, low=40.0, close=40.0)
    thread = start(db_session, user_id, svc)
    flat = lane(db_session, user_id, svc, thread, "FLAT")
    order(db_session, user_id, svc, flat, "buy", "limit", limitPrice=45.0, timeInForce="gtc")
    db_session.commit()
    slow = SlowFirstLoad(svc.history)
    slow.arm(hold=1.0)  # the Jump loads Tuesday's bars while it holds the lock
    caplog.set_level(logging.WARNING, logger=lockwatch.__name__)

    jumped = live.post(f"{BASE}/threads/{thread.id}/clock", json={"to": at(1, "12:00").isoformat()}, headers=HEADERS)
    quick = live.get(f"{BASE}/threads/{thread.id}/clock", headers=HEADERS)

    assert jumped.status_code == quick.status_code == 200
    held = [r.getMessage() for r in caplog.records if r.name == lockwatch.__name__]
    assert len(held) == 1, held  # the quick read held it for milliseconds and is not named
    assert held[0].startswith("thread row lock held 1.") and held[0].endswith(
        f"by POST {BASE}/threads/{{thread_id}}/clock"
    )


def test_the_apps_warnings_reach_stdout_with_a_time_and_a_logger_name() -> None:
    """uvicorn configures only its own loggers: without the app's handler these records are bare last-resort lines."""
    code = "import logging; import ai_trading.api.app; logging.getLogger('ai_trading.replay.x').warning('boom %s', 1)"
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True).stdout
    assert out.rstrip().endswith("WARNING ai_trading.replay.x: boom 1") and out[:4].isdigit()
