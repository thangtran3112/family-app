---
paths:
  - "packages/family-desk/**"
---

# Family Desk Practice rules

Paths in `paths:` are relative to `ai-trading/`. These are owner decisions for the Family Desk Practice replay. ADR-0025 (accepted 2026-11-03) supersedes ADR-0023 whole and replaces the day-trade model with one freestyle thread. Where an ADR records a decision, it is cited; owner decisions with no ADR say so.

## Keyboard

- The Practice replay has no keyboard shortcuts: no key map, no key legend, no `aria-keyshortcuts`, no key chips on buttons. Owner decision, no ADR.
- Escape may still close a popover, dialog or form, and leave full screen.

## Indicators and chart

- The replay's left rail shows the technical indicators: RSI 14, MACD 12/26/9, VWAP, EMA 9/21. They are the server's causal values at the thread time, from the same cut as the bars (ADR-0022, invariants 4 and 6). The browser lines them up with the bars and computes nothing (`frontend/lib/replay/serverIndicators.ts`). No value may use a bar past the revealed one.
- The chart has no time control. ADR-0025 removes "the chart JumpMenu, 'To the next signal', standalone 'Replay again'". Time moves only at the thread, on its Summary: Play, Pause, speed, Jump and Next open (`frontend/components/practice/hub/ThreadClockPanel.tsx`).
- The chart library is lightweight-charts 5.2.0 (`frontend/package.json`). It clamps `setVisibleLogicalRange` so that two bars stay on screen (`frontend/lib/chart-data.ts`, `pinnedRange`). A new bar hands every series its whole data again, so a long series is cut into runs with `ChunkedSeries` (`frontend/lib/chart-chunks.ts`).

## Clock

- One clock per freestyle thread, kept on the server. It is "a function of wall time, not of a connection": `target = revealed_through + speed x (now - anchor)` is settled whenever it is read, so it survives logout and a closed laptop (ADR-0018, Decision).
- The clock moves forward only. A past `to` returns 422 ("Time only moves forward") (ADR-0025, "Forward only, everywhere").
- Jump sets the clock forward to a date and time (`POST /threads/{id}/clock` with `{"to": ...}`). Next open is a Jump preset to the first 9:30 ET open after the clock: "Skip day is renamed **Next open**" (ADR-0025, "Jump and Skip day both preserve positions").
- The clock stops on its own only at the horizon: "a running clock clamps there and pauses ... the only thing that stops time on its own" (ADR-0025, "Upper bound is data, not a lesson"). A position "lives through the close, the night, a weekend" (ADR-0025, Consequences). A crossed stop never stops time; it is flagged on its position (ADR-0018, amendment 2026-11-02 (b)).
- Positions persist. A position changes only by your explicit Close, Sell or Buy, a resting order you placed filling, or a corporate-action restatement. The clock, a Jump, Next open, pause, logout and thread close close nothing (ADR-0025, "Positions persist").
- Resting orders fill as the clock crosses them, including across days inside a Jump (ADR-0025, "Resting orders fill eagerly").
- No day apparatus: no day list, no End day, no Skip day, no per-day review. ADR-0025 deletes "the block of days ... per-day review ... the practice window, 'Pass/skipped day'". `frontend/e2e/desk/hub-helpers.ts` asserts the Summary has "no End day, Skip day, Swing, hand-over or numbered day".
- No practice guidance, prompts or coaching (ADR-0018, amendment 2026-11-02; ADR-0016, "No coaching"). The five-trade day cap is gone (ADR-0016). System capacity is separate: `MAX_ACTIVE_THREADS = 10` counts all threads, and the 49-name cap applies to the Screen and to names a thread holds (ADR-0025, "Capacity restated").

## Orders

- The Practice ticket has two order routes only: `POST /api/desk/replay/sessions/{id}/orders` and `DELETE /api/desk/replay/sessions/{id}/orders/{order_id}` (ADR-0016; `PRACTICE_ORDER_ROUTES` in `backend/tests/api/test_mvp_routes.py`).
- The order guards fail on any new order route or control: the route guard in `backend/tests/api/test_mvp_routes.py` and the order-control guard in `frontend/e2e/desk/guards.spec.ts`. Read ADR-0016 before you add UI near the ticket.
- Time in force is GTC (default) or Day. A Day order expires at the extended close of its placement session. A closing order is reduce-only (ADR-0025, "Order lifetime (amends ADR-0016)").
- Cash is the only trading size rule. An entry is refused only when its notional is more than the free cash (ADR-0016, "One size rule: cash").

## Gates

Run from `ai-trading/packages/family-desk/`.

- Install: `pnpm install --frozen-lockfile` in `contracts/` and in `frontend/` (`contracts/pnpm-lock.yaml`, `frontend/pnpm-lock.yaml`).
- Frontend, in `frontend/`: `pnpm typecheck && pnpm lint && pnpm test`.
- Contracts, in `contracts/`: `pnpm typecheck && pnpm test`. The contracts package has no lint script.
- Backend, in `backend/`: `uv run ruff check . && uv run pytest -q`.
- E2E, from `backend/`: `scripts/e2e.sh`. It runs against the static export, so run `pnpm build` in `frontend/` first. It starts a throwaway Postgres 17 container. Pick free ports with `DESK_E2E_DB_PORT` (default 55438), `DESK_E2E_API_PORT` (default 18044) and `DESK_E2E_PROXY_PORT` (default 18045). Arguments after `--` go to `tests/e2e/run.py`.
