# ADR-0027: Indicator source — the server computes the replay's core set, the browser computes chart-only extras

Status: accepted 2026-12-15, owner's decision. Supersedes the indicator bullet of [ADR-0020](ADR-0020-immersive-broker-presentation.md) (the left-rail indicator source). Refines [ADR-0022](ADR-0022-one-thread-time.md) invariant 4 without changing it. Builds on [ADR-0025](ADR-0025-freestyle-thread-persistent-positions.md), which removed the swing Daily view.

The Practice replay has one indicator source for its core set and one rule for everything else. The decision covers the Practice replay only. The live workspace (`ai-trading/packages/family-desk/frontend/components/workspace/ChartWorkspace.tsx`) computes its series in the browser and is unchanged.

**Why.** ADR-0020 said the replay's left-rail indicators are computed in the browser by `buildChartSeries` over the revealed bars. ADR-0022, invariant 4, says the server returns price and indicators from one cut in one call, and the browser draws them without recomputing. The code follows ADR-0022 for the core set: `frontend/lib/replay/serverIndicators.ts` lines the server's rows up with the bars, and `buildChartSeries` takes the server's values when it is given them (`frontend/lib/desk/workspace.ts:91-116`). The chart's extras (SMA 50 and 200, Bollinger 20/2, Stochastic 14/3/3, ATR 14, added by PR #473) are computed in the browser from the revealed bars. The server also computes SMA, Stochastic and ATR for the rules it evaluates. Replay signals run `core.evaluate.evaluate` over the replay day and its lookback, and the playhead releases each signal when its bar closes (`backend/src/ai_trading/replay/signals.py:1-2`, `:169-174`). That engine evaluates the `sma`, `atr` and `stochastic` operands on the bars it is given (`backend/src/ai_trading/core/evaluate.py:186-198`). Alerts run the same engine on live bars (`backend/src/ai_trading/alerts/runtime.py:263`). The Technicals endpoint reads `core/bias.py` and `core/panel.py`. So one indicator can have two implementations, one on each side. This ADR says which side owns which indicator, and why the two agree.

**Decision.**

1. **The core set is the server's.** RSI 14, MACD 12/26/9, VWAP and EMA 9 and 21 are computed on the server, causally, at the thread time, from the same cut as the bars (`backend/src/ai_trading/replay/frames.py:48-69`). The replay chart and the left rail draw those rows, lined up by bar open. For the replay, the browser computes none of them. ADR-0020's sentence that the browser computes the left rail is superseded for this set.

2. **Chart-only extras may be computed in the browser.** SMA 50 and 200, Bollinger 20/2, Stochastic 14/3/3 and ATR 14 (`frontend/lib/indicators.ts`) are computed by `buildChartSeries` only from the revealed bars, and only while the setting is on (`frontend/lib/replay/chartPrefs.ts`, `replayIndicators`). The input is the revealed bars, so look-ahead is impossible by construction. `frontend/lib/indicators.golden.test.ts` also checks that each new indicator at bar i is the same whether or not later bars exist.

3. **Criterion for an indicator.**
   - The server computes an indicator for the rules it evaluates: signals, alerts, screens and the Technicals endpoint.
   - The replay chart draws server rows for the core set.
   - A chart-only extra may be computed in the browser from the revealed bars. The browser and server implementations are both pinned to the shared golden fixture `contracts/fixtures/indicator-golden-v1/golden.json` (and to TA-Lib 0.8.3 values at the last bar), so they agree within tolerance.
   - An indicator that a thread-scoped server feature also uses must have one implementation, or add itself to that golden fixture.
   - Never compute from bars that are not yet revealed. Never compute from the live Technicals endpoint.

4. **ADR-0022 invariant 4 holds as written** for what the replay payload returns. The extras are not in that payload. They are a second, chart-only computation over the same revealed bars.

**Golden tests, as they stand.** `frontend/lib/indicators.golden.test.ts` pins:
- RSI 14 to the Wilder worked example, and the daily indicators (RSI, MACD, EMA 9 and 21) to TA-Lib 0.8.3 at the last bar of 300 real TSLA daily bars;
- SMA 50, 100 and 200, Stochastic 14/3/3 and ATR 14 to TA-Lib at the last bar;
- Bollinger's middle to TA-Lib's SMA 20. The bands are checked only for symmetry, not against TA-Lib;
- minute VWAP to an independent loop.

`backend/tests/test_indicator_golden.py` reads the same `golden.json` and pins the server's EMA, RSI, MACD, SMA, Stochastic and ATR to it. The server computes no Bollinger, so the browser alone pins Bollinger. EMA is seeded with the first value, so it differs from TA-Lib's SMA-seeded EMA by a transient that decays.

**Consequences.**
- The header price, the forming candle, the left rail and the core lines of the chart still read one payload. Nothing changes on the wire.
- Each extra that is switched on costs one browser pass over the revealed bars. `buildChartSeries` memoizes that pass per bars array.
- Stochastic, ATR and SMA exist twice: on the server for the rules, and in the browser for the chart. The two agree through the shared golden fixture, not by construction. If the owner wants one implementation for them, the change moves them to server rows. That is a code change and is outside this ADR.
- `buildChartSeries` still computes the core set in the browser when it gets no server rows. The live workspace uses that path (`ChartWorkspace.tsx:66`). The replay never takes it. Its tests do (`frontend/lib/replay/indicatorsView.test.ts`).
- The comments in `frontend/lib/replay/indicatorsView.ts` and `frontend/components/practice/replay/IndicatorsPanel.tsx` that described a swing Daily view are corrected, because ADR-0025 removed that view.
