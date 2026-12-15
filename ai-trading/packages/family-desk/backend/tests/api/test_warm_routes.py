"""A Jump (and Next open) and a new lane warm their data day BEFORE the thread row lock (`replay/warm.py`).

The move and the live Screen polls that follow a Jump read the target day under the lock; if it is cold, that is the
incident (production 2026-12-15). These tests count the calls that reach the fake provider.
"""

from typing import Any

import pytest
from conftest import OTHER_EMAIL, auth_headers
from daily_world import DAYS, NOW, _build_world, make_services
from fastapi.testclient import TestClient
from sqlalchemy import select

from ai_trading.api.app import app
from ai_trading.api.replay import get_services
from ai_trading.cli.seed_technical import seed_user
from ai_trading.core.calendar import ET, et
from ai_trading.db.models import FilterStrategy, User
from ai_trading.replay import clock as clock_mod
from ai_trading.replay import plan as plan_mod
from ai_trading.replay import warm

BASE = "/api/desk/replay"


def _iso(day: int, hhmm: str) -> str:
    return et(DAYS[day], hhmm).tz_convert(ET).isoformat(timespec="seconds")


@pytest.fixture(autouse=True)
def fresh_warm_state():
    warm.reset()
    yield
    warm.reset()


@pytest.fixture
def api(client: TestClient, db_session):
    world = _build_world()
    services = make_services(world)
    app.dependency_overrides[get_services] = lambda: services
    client.get(f"{BASE}/threads", headers=auth_headers())  # creates the user
    user_id = db_session.execute(select(User.id).where(User.email == "owner@example.com")).scalar_one()
    seed_user(db_session, user_id, now=NOW)
    db_session.commit()
    gap_up = db_session.execute(
        select(FilterStrategy.id).where(FilterStrategy.owner_user_id == user_id, FilterStrategy.name == "Gap up")
    ).scalar_one()
    body = {
        "schemaVersion": 1,
        "mode": "day",
        "startingBalance": 50000,
        "plan": {"stopNoteOnEntry": "no", "tradeOnlyOnSignal": "no"},
        "setup": {
            "schemaVersion": 2,
            "startAt": _iso(0, "10:00"),
            "screen": {"filters": [{"id": gap_up}], "maxList": 30},
            "setup": {"interval": "5m", "session": "regular", "armed": []},
        },
    }
    made = client.post(f"{BASE}/threads", json=body, headers=auth_headers())
    assert made.status_code == 200, made.text
    return client, services, world, made.json()["thread"]["id"]


def _go_cold(services, world) -> None:
    services.store_factory(None).blobs.clear()
    services.history._lru.clear()
    world.calls.clear()


def _calls_inside(monkeypatch, module: Any, name: str, world) -> dict[str, int]:
    """Wrap `module.name` and record how many provider calls it made itself."""
    real = getattr(module, name)
    made: dict[str, int] = {}

    def wrapped(*args, **kwargs):
        before = len(world.calls)
        try:
            return real(*args, **kwargs)
        finally:
            made[name] = len(world.calls) - before

    monkeypatch.setattr(module, name, wrapped)
    return made


def test_a_jump_on_a_running_clock_loads_the_target_day_before_the_move_and_the_live_polls_find_it_warm(
    api, monkeypatch
) -> None:
    client, services, world, thread_id = api
    lane = client.post(f"{BASE}/threads/{thread_id}/lanes", json={"symbol": "GAPPER"}, headers=auth_headers())
    bought = client.post(
        f"{BASE}/sessions/{lane.json()['id']}/marks",
        json={"schemaVersion": 1, "kind": "long_entry", "shares": 100},
        headers=auth_headers(),
    )
    assert bought.status_code == 200, bought.text
    running = client.post(f"{BASE}/threads/{thread_id}/clock", json={"running": True}, headers=auth_headers())
    assert running.status_code == 200, running.text
    _go_cold(services, world)
    assert client.get(f"{BASE}/threads/{thread_id}/clock", headers=auth_headers()).status_code == 200
    world.calls.clear()  # Monday, the day she is in, is warm as it is in life; Tuesday, the target, is cold
    inside = _calls_inside(monkeypatch, clock_mod, "control", world)

    jumped = client.post(f"{BASE}/threads/{thread_id}/clock", json={"to": _iso(1, "10:00")}, headers=auth_headers())
    assert jumped.status_code == 200, jumped.text
    loaded_by_the_route = len(world.calls)
    screen = client.get(f"{BASE}/threads/{thread_id}/screen?live=true", headers=auth_headers())
    clock = client.get(f"{BASE}/threads/{thread_id}/clock", headers=auth_headers())

    assert screen.status_code == clock.status_code == 200
    assert loaded_by_the_route > 0  # the warm-up ran in the route...
    assert inside["control"] == 0, world.calls  # ...so the locked move asked the provider for nothing
    assert len(world.calls) == loaded_by_the_route  # and so did the live Screen read and the clock read after it


def test_opening_a_new_lane_loads_its_day_before_the_thread_lock(api, monkeypatch) -> None:
    client, services, world, thread_id = api
    _go_cold(services, world)
    inside = _calls_inside(monkeypatch, plan_mod, "open_lane", world)

    opened = client.post(f"{BASE}/threads/{thread_id}/lanes", json={"symbol": "FLAT"}, headers=auth_headers())

    assert opened.status_code == 200, opened.text
    assert len(world.calls) > 0 and inside["open_lane"] == 0


def test_a_name_off_the_screen_is_not_loaded_by_the_lane_warm_up(api) -> None:
    client, services, world, thread_id = api
    _go_cold(services, world)

    opened = client.post(f"{BASE}/threads/{thread_id}/lanes", json={"symbol": "ZZZZ"}, headers=auth_headers())

    assert opened.status_code == 422
    assert world.calls == []  # an arbitrary symbol never reaches the provider through the warm-up


def test_a_stranger_cannot_make_the_server_load_a_day_for_a_thread_that_is_not_hers(api, db_session, client) -> None:
    _, services, world, thread_id = api
    db_session.add(User(email=OTHER_EMAIL, settings={}))
    db_session.commit()
    _go_cold(services, world)

    jump = client.post(
        f"{BASE}/threads/{thread_id}/clock", json={"to": _iso(1, "10:00")}, headers=auth_headers(OTHER_EMAIL)
    )
    lane = client.post(f"{BASE}/threads/{thread_id}/lanes", json={"symbol": "FLAT"}, headers=auth_headers(OTHER_EMAIL))

    assert (jump.status_code, lane.status_code) == (404, 404)
    assert world.calls == []
