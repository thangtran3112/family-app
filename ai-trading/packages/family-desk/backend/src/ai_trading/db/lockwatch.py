"""Say which route held a practice thread's row lock for too long.

A thread's row lock is taken by `SELECT ... FROM practice_threads ... FOR UPDATE` and lives until the transaction ends.
One request that kept it across a slow data load froze the whole thread for 90 s (2026-12-15) and the logs named
nothing: Postgres said "lock timeout" on the victims, uvicorn printed access lines. `watch` hangs two engine events on
the API's engine: the first locking statement of a transaction stamps the time its lock was granted on the connection,
and the transaction's commit or rollback logs a WARNING with the route and the seconds when that was `SLOW_LOCK_S` ago
or more. A statement that timed out waiting never stamps, so only the holder is named.
"""

import logging
import time
from typing import Any

from sqlalchemy import event
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session

log = logging.getLogger(__name__)

SLOW_LOCK_S = 2.0
ROUTE_KEY = "route"  # `Session.info[ROUTE_KEY]`: set by `api.auth.get_session` to the route that owns the session
_LOCKED_AT = "thread_lock_at"


@event.listens_for(Session, "after_begin")
def _tag_route(session: Session, transaction: Any, connection: Connection) -> None:
    """Every transaction (a request may commit and start another) tells its pooled connection which route it serves."""
    connection.info[ROUTE_KEY] = session.info.get(ROUTE_KEY)


def _locks_a_thread(statement: str) -> bool:
    return "FOR UPDATE" in statement and "practice_threads" in statement


def watch(engine: Engine) -> None:
    @event.listens_for(engine, "after_cursor_execute")
    def _stamp(conn: Connection, cursor: Any, statement: str, *rest: Any) -> None:
        if _LOCKED_AT not in conn.info and _locks_a_thread(statement):
            conn.info[_LOCKED_AT] = time.monotonic()

    def _report(conn: Connection) -> None:
        locked_at = conn.info.pop(_LOCKED_AT, None)
        if locked_at is not None and (held := time.monotonic() - locked_at) >= SLOW_LOCK_S:
            log.warning("thread row lock held %.1fs by %s", held, conn.info.get(ROUTE_KEY) or "unknown route")

    event.listen(engine, "commit", _report)
    event.listen(engine, "rollback", _report)
