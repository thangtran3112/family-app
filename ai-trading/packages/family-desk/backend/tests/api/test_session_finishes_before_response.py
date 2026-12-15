"""A route's session is committed (or rolled back) before its response is sent.

A yield dependency with the default `scope="request"` finishes after the response has gone out. A client that reads a
row from its next request, right after the create response, can then reach the server before the commit lands and get
404 `practice thread not found`. `SessionDep` (`api/auth.py`) uses `scope="function"`, so the session ends before the
response. These tests wrap the app in an ASGI layer that records when `http.response.start` leaves, and use a session
that records when it commits, rolls back and closes.
"""

from collections.abc import Iterable, Iterator
from typing import Any

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from ai_trading.api.app import app as desk_app
from ai_trading.api.auth import SessionDep, get_session


class RecordingSession:
    """Stands in for `Session`: `session_scope` calls only `commit`, `rollback` and `close`. Records them in order.
    `get_session` tags it with its route in `info`."""

    def __init__(self, events: list[str]) -> None:
        self._events = events
        self.info: dict[str, Any] = {}

    def commit(self) -> None:
        self._events.append("commit")

    def rollback(self) -> None:
        self._events.append("rollback")

    def close(self) -> None:
        self._events.append("close")


def _recording_client(events: list[str]) -> TestClient:
    app = FastAPI()
    app.state.session_factory = lambda: RecordingSession(events)

    @app.post("/created")
    def created(db: Session = SessionDep) -> dict[str, bool]:
        return {"created": True}

    @app.post("/refused")
    def refused(db: Session = SessionDep) -> dict[str, bool]:
        raise HTTPException(status_code=409, detail="already exists")

    async def asgi(scope: Any, receive: Any, send: Any) -> None:
        async def send_and_record(message: dict[str, Any]) -> None:
            if message["type"] == "http.response.start":
                events.append(f"response {message['status']}")
            await send(message)

        await app(scope, receive, send_and_record)

    return TestClient(asgi)


@pytest.fixture
def events() -> list[str]:
    return []


def test_the_commit_lands_before_the_response_is_sent(events: list[str]) -> None:
    response = _recording_client(events).post("/created")

    assert response.status_code == 200
    assert events == ["commit", "close", "response 200"]


def test_an_http_error_rolls_back_before_the_response_and_is_unchanged(events: list[str]) -> None:
    response = _recording_client(events).post("/refused")

    assert response.status_code == 409
    assert response.json() == {"detail": "already exists"}
    assert events == ["rollback", "close", "response 409"]


def _session_dependants(dependant: Any) -> Any:
    for sub in dependant.dependencies:
        if sub.call is get_session:
            yield sub
        yield from _session_dependants(sub)


def _api_routes(routes: Iterable[Any]) -> Iterator[APIRoute]:
    # FastAPI wraps each included router in an `_IncludedRouter` that keeps the router as `original_router`.
    for route in routes:
        if isinstance(route, APIRoute):
            yield route
        elif nested := getattr(route, "original_router", None):
            yield from _api_routes(nested.routes)


def test_every_desk_route_takes_a_session_that_ends_before_its_response() -> None:
    """The choke point: a new route that declares `Depends(get_session)` without the alias brings the race back."""
    checked = 0
    for route in _api_routes(desk_app.router.routes):
        for sub in _session_dependants(route.dependant):
            checked += 1
            assert sub.scope == "function", f"{route.path} ends its session after the response"
    assert checked > 0
