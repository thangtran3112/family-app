---
paths:
  - "packages/family-desk/**"
---

# Family Desk Practice rules

Paths in this file's `paths:` are relative to `ai-trading/`. These are owner decisions for the Family Desk Practice replay and its day-trade thread. Where an ADR records the decision, it is cited; the others have no ADR yet.

## Keyboard

- The Practice replay has no keyboard shortcuts: no key map, no key legend, no `aria-keyshortcuts`, no key chips on buttons. Owner decision, no ADR.
- Escape may still close a popover, dialog or form, and leave full screen.

## Left rail and chart

- The replay's left rail shows the technical indicators: RSI 14, MACD 12/26/9, VWAP, EMA 9/21. They are the server's causal values at the thread time, from the same cut as the bars (ADR-0022, invariants 4 and 6). The browser lines them up with the bars and computes nothing (`frontend/lib/replay/serverIndicators.ts`). No value may use a bar past the revealed one.
- A day-trade chart has no Back or End-day bar. The day-trade replay workspace carries no clock transport; End day and Skip day sit on the thread Summary (ADR-0018, "End day moves to the Summary").
- The chart library is lightweight-charts 5.2.0 (`frontend/package.json`). It clamps `setVisibleLogicalRange` so that two bars stay on screen (`frontend/lib/chart-data.ts`, `pinnedRange`). A new bar hands every series its whole data again, so a long series is cut into runs with `ChunkedSeries` (`frontend/lib/chart-chunks.ts`).

## Clock

- A day-trade thread has one clock, kept on the server. Thread time is real time minus a gap (ADR-0018, amendment 2026-11-02 (b)).
- Only three user acts change the gap: Pause, a faster speed (2x, 5x, 10x), and Skip day (ADR-0018, amendment 2026-11-02 (b)). End day does not move the clock; it is a deliberate review action at the clock (same amendment).
- The market is real and runs around the clock. Nothing at the 16:00 close, after hours, overnight or on a weekend stops, ends or jumps the clock (ADR-0018, amendment 2026-11-02 (b)).
- Skip day jumps to the next trading day's start, ends the day, and opens the next day (ADR-0023).
- No stops, prompts, caps or coaching. A crossed stop is flagged on its position and never stops the clock (ADR-0018, amendment 2026-11-02 (b)). No practice guidance of any kind (ADR-0018, amendment 2026-11-02).
- The window end ("Focus until") is a display mark only. It stops nothing (ADR-0018, amendment 2026-11-02 (b), "Display only").

## Orders

- The Practice ticket has two order routes only: `POST /api/desk/replay/sessions/{id}/orders` and `DELETE /api/desk/replay/sessions/{id}/orders/{order_id}` (ADR-0016; `PRACTICE_ORDER_ROUTES` in `backend/tests/api/test_mvp_routes.py`).
- The order guards fail on any new order route or control: the route guard in `backend/tests/api/test_mvp_routes.py` and the order-control guard in `frontend/e2e/desk/guards.spec.ts`. Read ADR-0016 before you add UI near the ticket.
- Cash is the only size rule. An entry is refused only when its notional is more than the free cash. There is no cap on open holds (ADR-0016).

## Gates

Run from `ai-trading/packages/family-desk/`.

- Install: `pnpm install --frozen-lockfile` in `contracts/` and in `frontend/` (`contracts/pnpm-lock.yaml`, `frontend/pnpm-lock.yaml`).
- Frontend, in `frontend/`: `pnpm typecheck && pnpm lint && pnpm test`.
- Contracts, in `contracts/`: `pnpm typecheck && pnpm test`. The contracts package has no lint script.
- Backend, in `backend/`: `uv run ruff check . && uv run pytest -q`.
- E2E, from `backend/`: `scripts/e2e.sh`. It runs against the static export, so run `pnpm build` in `frontend/` first. It starts a throwaway Postgres 17 container. Pick free ports with `DESK_E2E_DB_PORT` (default 55438), `DESK_E2E_API_PORT` (default 18044) and `DESK_E2E_PROXY_PORT` (default 18045). Arguments after `--` go to `tests/e2e/run.py`.
