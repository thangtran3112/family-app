import type { Page } from "@playwright/test";
import { chartPalette } from "../../lib/desk/chartPalette.ts";
import { stepBar } from "./clock-helpers";
import { expect, openDesk, prepareDesk, test } from "./helpers";
import { DAY, ET_OFFSET, createThreadByApi, openLaneByApi, playByApi } from "./hub-helpers";

// A replay chart is hers to drag and zoom: drag to pan, the wheel and a trackpad pinch (ctrl+wheel) to zoom. Each bar the clock reveals (and each poll
// while it runs) used to move a view she had zoomed or scrolled back to its newest bar, because the follow test ("the right edge is no more than a bar
// and a half behind the newest bar") also held for a zoom about the cursor and for a scroll toward the blank: the chart could not be focused on one
// stretch. The view follows only while it is parked where the follow put it, and a view she moved stays exactly where she put it (the library's
// own shift of a view with the newest bar on screen is off on a followed chart). The stub's 5m lane on XOM is a few thousand lookback bars with the
// session opening at 9:30 ET; the market moves through the thread's clock route, as in `practice-chart-follow.spec.ts`.

const SYMBOL = "XOM"; // a name no other spec opens on its own: the server keeps the prepared bars of every name it has served

type Candles = {
  /** Where the newest candle is on the plot: the rightmost column that holds a candle, as a share of the plot's width. */
  right: number;
  /** How many bars are in view: runs of candle columns. */
  bars: number;
  /** The first 60 candle columns from the left edge, far from the newest bar. A view that has not moved has the same ones after a new bar (a shift of one bar moves every one of them), a zoom or a scroll changes them. */
  columns: string;
};

async function readCandles(page: Page): Promise<Candles> {
  const plot = page.locator("section[aria-label$='market chart'] canvas").first();
  return plot.evaluate((canvas, colours) => {
    const { width, height } = canvas as HTMLCanvasElement;
    const { data } = (canvas as HTMLCanvasElement).getContext("2d")!.getImageData(0, 0, width, height);
    const [[ur, ug, ub], [dr, dg, db]] = colours.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))) as [number[], number[]];
    const near = (i: number) => data[i + 3]! > 0 && ((Math.abs(data[i]! - ur!) < 12 && Math.abs(data[i + 1]! - ug!) < 12 && Math.abs(data[i + 2]! - ub!) < 12) || (Math.abs(data[i]! - dr!) < 12 && Math.abs(data[i + 1]! - dg!) < 12 && Math.abs(data[i + 2]! - db!) < 12));
    let right = -1;
    let bars = 0;
    let inside = false;
    const columns: number[] = [];
    for (let x = 0; x < width; x++) {
      let run = 0;
      let candle = false;
      for (let y = 0; y < height && !candle; y++) {
        run = near((y * width + x) * 4) ? run + 1 : 0;
        candle = run >= 4;
      }
      if (candle) {
        right = x;
        if (columns.length < 60) columns.push(x);
      }
      if (candle && !inside) bars += 1;
      inside = candle;
    }
    return { right: right < 0 ? -1 : right / width, bars, columns: columns.join(",") };
  }, [chartPalette.up, chartPalette.down]);
}

for (const clock of ["paused", "running at 10x"] as const) {
  test(`a replay chart can be dragged and zoomed, and a new bar leaves the view where she put it, clock ${clock}`, async ({ page, context }) => {
    test.setTimeout(300_000);
    await prepareDesk(context);
    const threadId = await createThreadByApi(context, { interval: "5m" });
    const sessionId = await openLaneByApi(context, threadId, SYMBOL);
    await openDesk(page, `/practice/replay?id=${sessionId}`);
    await expect(page.getByRole("heading", { name: SYMBOL, level: 1 })).toBeVisible();
    await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
    await stepBar(page, 2);
    if (clock === "running at 10x") await playByApi(context, threadId, 10);
    // The clock is on the server: a running clock answers each poll (every 2 s) with the forming bar changed, and a paused one needs its bars stepped.
    const settle = async () => {
      if (clock === "paused") await stepBar(page);
      else await page.waitForTimeout(5_000);
      await page.waitForTimeout(500);
    };
    /** The view must be where it was: the same candle columns and bars in view after the next bar. */
    const staysPut = async (what: string, before: Candles) => {
      await settle();
      const after = await readCandles(page);
      expect(after.columns, `${what}: the next bar leaves the view where it was`).toBe(before.columns);
      // (a new candle can come into view at the edge: one bar more or less is the same zoom)
      expect(Math.abs(after.bars - before.bars), `${what}: and its zoom`).toBeLessThanOrEqual(1);
    };
    const moved = async (message: string, change: (now: Candles) => boolean, then?: Candles) => {
      await expect.poll(async () => change(await readCandles(page)), { message, timeout: 10_000 }).toBe(true);
      return then ?? (await readCandles(page));
    };

    const plot = (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;
    const x = plot.x + plot.width / 3;
    const y = plot.y + plot.height / 3;
    await expect.poll(async () => (await readCandles(page)).right, { message: "parked at the newest bar: its candle is near the right edge", timeout: 20_000 }).toBeGreaterThan(0.8);
    const parked = await readCandles(page);
    await settle();
    expect((await readCandles(page)).right, "a view she has not touched follows the newest bar").toBeGreaterThan(0.8);

    // A pinch out while the view is parked at the newest bar: its right edge moves past the newest bar's place, the old follow test still held there
    // and the next bar moved the view back to it.
    await page.mouse.move(x, y);
    await page.keyboard.down("Control");
    for (let tick = 0; tick < 3; tick += 1) await page.mouse.wheel(0, 700);
    await page.keyboard.up("Control");
    const pinchedOut = await moved("a pinch out zooms", (now) => now.bars > parked.bars);
    await staysPut("pinch out from the newest bar", pinchedOut);

    // Drag left (toward the blank space): the newest candle moves left of its place, and the next bar leaves it there.
    const drag = async (dx: number) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 12 });
      await page.mouse.up();
    };
    const before = await readCandles(page);
    await drag(-plot.width / 8);
    const ahead = await moved("drag left pans toward the blank space", (now) => now.columns !== before.columns);
    await staysPut("drag left", ahead);

    // Drag right (back in time) by more than the blank space: a candle reaches the right edge, and the next bar leaves it so.
    // (the pinch above left a wide view with a wide blank space: drag until it is gone)
    for (let drags = 0; drags < 4 && (await readCandles(page)).right <= 0.97; drags += 1) await drag(plot.width * 0.6);
    const back = await moved("drag right pans back in time", (now) => now.right > 0.97);
    await staysPut("drag right", back);

    // The wheel zooms in about the cursor: fewer bars across the plot.
    await page.mouse.move(x, y);
    for (let tick = 0; tick < 8; tick += 1) await page.mouse.wheel(0, -400);
    const zoomed = await moved("the wheel zooms in", (now) => now.bars < back.bars);
    await staysPut("wheel zoom", zoomed);

    // A trackpad pinch (ctrl+wheel) zooms out about the cursor, with the same rule.
    await page.keyboard.down("Control");
    for (let tick = 0; tick < 8; tick += 1) await page.mouse.wheel(0, 700);
    await page.keyboard.up("Control");
    const pinched = await moved("a pinch zooms out", (now) => now.columns !== zoomed.columns);
    await staysPut("pinch", pinched);
  });
}

test("a 5m lane with fewer pre-open bars than its first draw follows the newest bar from the first session bar on", async ({ page, context }) => {
  test.setTimeout(240_000);
  // The stub's lane has ten sessions of lookback; keep the pre-market of the day only (04:00 ET on, 66 bars of 5m: fewer than the 78 of a first draw), as a name with a short history has.
  const from = Date.parse(`${DAY}T04:00:00${ET_OFFSET}`);
  await page.route(/\/replay\/sessions\/\d+\/(feed|advance)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.bars = body.bars.filter((bar: { t: string }) => Date.parse(bar.t) >= from);
    if (body.indicators) body.indicators.rows = body.indicators.rows.filter((row: { t: string }) => Date.parse(row.t) >= from);
    await route.fulfill({ response, json: body });
  });
  await prepareDesk(context);
  const threadId = await createThreadByApi(context, { interval: "5m" });
  const sessionId = await openLaneByApi(context, threadId, SYMBOL);
  await openDesk(page, `/practice/replay?id=${sessionId}`);
  await expect(page.getByRole("heading", { name: SYMBOL, level: 1 })).toBeVisible();
  await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
  await expect.poll(async () => (await readCandles(page)).right, { message: "the lookback is on screen before the open", timeout: 20_000 }).toBeGreaterThan(0.5);

  // Before the fix the view kept the 12 blank slots of its waiting range all session: the newest candle sat near 0.75 of the plot.
  for (let bar = 1; bar <= 3; bar += 1) {
    await stepBar(page);
    await expect.poll(async () => (await readCandles(page)).right, { message: `bar ${bar}: the newest candle is near the right edge`, timeout: 20_000 }).toBeGreaterThan(0.8);
  }
});
