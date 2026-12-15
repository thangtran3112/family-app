---
paths:
  - "packages/family-desk/**"
---

# Family Desk Practice rules

Paths in `paths:` are relative to `ai-trading/`. These are owner decisions for the Family Desk Practice replay. ADR-0016 is `proposed`, not accepted: where a rule rests on it, the rule says so. ADR-0025 (accepted 2026-11-03) supersedes ADR-0023 whole and replaces the day-trade model with one freestyle thread. Where an ADR records a decision, it is cited; owner decisions with no ADR say so.

## Keyboard

- The Practice replay has no keyboard shortcuts: no key map, no key legend, no `?` overlay, no key chips on buttons, no `aria-keyshortcuts` (ADR-0020, "No keyboard shortcuts anywhere in Practice"). Clickable Buy, Sell, Close, Stop and Note buttons stay: "they are controls, not shortcuts" (ADR-0020).
- Escape still leaves full screen, and closes the stock Peek drawer: "Escape/Close/scrim close it" (ADR-0020).

## Indicators and chart

- The replay's left rail shows the technical indicators: RSI 14, MACD 12/26/9, VWAP, EMA 9/21. They are the server's causal values at the thread time, from the same cut as the bars (ADR-0022, invariants 4 and 6). The browser lines them up with the bars and computes nothing (`frontend/lib/replay/serverIndicators.ts`). No value may use a bar past the revealed one.
- Ruling (owner, 2026-12-15, [ADR-0027](../../decisions/adr/ADR-0027-indicator-source-server-core-browser-extras.md)): RSI, MACD, VWAP and EMA 9/21 are the server's (ADR-0022 holds for them; ADR-0020's browser sentence is superseded). Chart extras (SMA 50/200, Bollinger, Stochastic, ATR) may be computed in the browser from the revealed bars, only while toggled on. The criterion below says which case each falls under.
- Criterion for an indicator (ADR-0027): a thread-scoped server feature is a signal or alert the server evaluates on the replay clock. (a) No server counterpart (Bollinger): a chart-only extra, computed in the browser from the revealed bars, pinned by its own golden test. (b) Has a server counterpart (SMA, ATR 14, Stochastic): both implementations stay, both pinned to `contracts/fixtures/indicator-golden-v1/golden.json`, and the browser extra is display-only. (c) A future indicator that a thread-scoped server feature also uses: one implementation (server rows), or a new case in `golden.json` plus a test in both `frontend/lib/indicators.golden.test.ts` and `backend/tests/test_indicator_golden.py`. Never from unrevealed bars or the live Technicals endpoint.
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
- No practice guidance, prompts or coaching (ADR-0018, amendment 2026-11-02). ADR-0016 (proposed) says "No coaching" and removes the five-trade day cap. System capacity is separate: `MAX_ACTIVE_THREADS = 10` counts all threads, and the 49-name cap applies to the Screen and to names a thread holds (ADR-0025, "Capacity restated").

## Orders

- The code enforces two Practice order routes only: `POST /api/desk/replay/sessions/{id}/orders` and `DELETE /api/desk/replay/sessions/{id}/orders/{order_id}` (`PRACTICE_ORDER_ROUTES` in `backend/tests/api/test_mvp_routes.py`). ADR-0016 is proposed.
- The route guard `test_no_route_can_place_preview_or_name_an_order_a_position_or_a_broker` (`backend/tests/api/test_mvp_routes.py`) fails on any `/api/desk` route whose path contains "order", "position" or "broker", except the watchlist reorder route and those two. The order-control guard in `frontend/e2e/desk/guards.spec.ts` fails on operable order controls. Read both guards before you add UI near the ticket.
- Time in force is GTC (default) or Day. A Day order expires at the extended close of its placement session. A closing order is reduce-only (ADR-0025, accepted, "Order lifetime (amends ADR-0016)"; ADR-0016 itself is proposed).
- Cash is the only trading size rule in the code: `check_buying_power` in `backend/src/ai_trading/replay/positions.py` refuses a fill only when `shares * price > free_cash_usd` (ADR-0016, proposed, "One size rule: cash").

## Gates

Run from `ai-trading/packages/family-desk/`.

- Install: `pnpm install --frozen-lockfile` in `contracts/` and in `frontend/` (`contracts/pnpm-lock.yaml`, `frontend/pnpm-lock.yaml`).
- Frontend, in `frontend/`: `pnpm typecheck && pnpm lint && pnpm test`.
- Contracts, in `contracts/`: `pnpm typecheck && pnpm test`. The contracts package has no lint script.
- Backend, in `backend/`: `uv run ruff check . && uv run pytest -q`.
- E2E, from `backend/`: `scripts/e2e.sh`. It runs against the static export, so run `pnpm build` in `frontend/` first. It starts a throwaway Postgres 17 container. Pick free ports with `DESK_E2E_DB_PORT` (default 55438), `DESK_E2E_API_PORT` (default 18044) and `DESK_E2E_PROXY_PORT` (default 18045). Arguments after `--` go to `tests/e2e/run.py`.
