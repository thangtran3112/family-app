import type { Page } from "@playwright/test";
import { chartPalette } from "../../lib/desk/chartPalette.ts";
import { stepBar } from "./clock-helpers";
import { expect, openDesk, prepareDesk, test } from "./helpers";
import { createThreadByApi, openLaneByApi, playByApi } from "./hub-helpers";

// A replay chart is hers to drag and zoom: drag to pan, the wheel and a trackpad pinch (ctrl+wheel) to zoom. Each bar the clock reveals (and each poll
// while it runs) used to move a view she had zoomed or scrolled back to its newest bar, because the follow test ("the right edge is no more than a bar
// and a half behind the newest bar") also held for a zoom about the cursor and for a scroll toward the blank: the chart could not be focused on one
// stretch. The view follows only while it is parked where the follow put it. The stub's 5m lane on XOM is a few thousand lookback bars with the session
// opening at 9:30 ET; the market moves through the thread's clock route, as in `practice-chart-follow.spec.ts`.

const SYMBOL = "XOM"; // a name no other spec opens on its own: the server keeps the prepared bars of every name it has served

type Candles = { right: number; bars: number };

/** Where the newest candle is on the plot (rightmost column that holds a candle, as a share of the plot's width) and how many bars are in view (runs of candle columns: a zoom changes it, a scroll does not). */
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
    for (let x = 0; x < width; x++) {
      let run = 0;
      let candle = false;
      for (let y = 0; y < height && !candle; y++) {
        run = near((y * width + x) * 4) ? run + 1 : 0;
        candle = run >= 4;
      }
      if (candle) right = x;
      if (candle && !inside) bars += 1;
      inside = candle;
    }
    return { right: right < 0 ? -1 : right / width, bars };
  }, [chartPalette.up, chartPalette.down]);
}

for (const clock of ["paused", "running at 10x"] as const) {
  test(`a replay chart can be dragged and zoomed, and a new bar leaves the view where she put it, clock ${clock}`, async ({ page, context }) => {
    test.setTimeout(240_000);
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

    const plot = (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;
    const x = plot.x + plot.width / 3;
    const y = plot.y + plot.height / 3;
    await expect.poll(async () => (await readCandles(page)).right, { message: "parked at the newest bar: its candle is near the right edge", timeout: 20_000 }).toBeGreaterThan(0.8);
    const parked = await readCandles(page);
    await settle();
    expect((await readCandles(page)).right, "a view she has not touched follows the newest bar").toBeGreaterThan(0.8);

    const drag = async (dx: number) => {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y, { steps: 12 });
      await page.mouse.up();
    };
    // Drag left (toward the blank space): the newest candle moves left of its place, and the next bar leaves it there.
    await drag(-plot.width / 8);
    await expect.poll(async () => (await readCandles(page)).right, { message: "drag left pans toward the blank space", timeout: 10_000 }).toBeLessThan(parked.right - 0.05);
    const ahead = await readCandles(page);
    await settle();
    expect((await readCandles(page)).right, "the next bar leaves the dragged view alone").toBeCloseTo(ahead.right, 1);

    // Drag right (back in time) by more than the blank space: a candle reaches the right edge, and the next bar leaves it so.
    await drag(plot.width / 3);
    await expect.poll(async () => (await readCandles(page)).right, { message: "drag right pans back in time", timeout: 10_000 }).toBeGreaterThan(0.97);
    await settle();
    expect((await readCandles(page)).right, "the next bar leaves the scrolled view alone").toBeGreaterThan(0.97);

    // The wheel zooms in about the cursor: fewer bars across the plot, and the next bar leaves that zoom alone.
    const before = (await readCandles(page)).bars;
    await page.mouse.move(x, y);
    for (let tick = 0; tick < 8; tick += 1) await page.mouse.wheel(0, -400);
    await expect.poll(async () => (await readCandles(page)).bars, { message: "the wheel zooms in", timeout: 10_000 }).toBeLessThan(before);
    const zoomed = await readCandles(page);
    await settle();
    const afterZoom = await readCandles(page);
    expect(Math.abs(afterZoom.bars - zoomed.bars), "the next bar leaves the zoom alone").toBeLessThanOrEqual(Math.ceil(zoomed.bars * 0.05));
    expect(afterZoom.right, "...and the view").toBeCloseTo(zoomed.right, 1);

    // A trackpad pinch (ctrl+wheel) zooms out about the cursor, with the same rule.
    await page.keyboard.down("Control");
    for (let tick = 0; tick < 8; tick += 1) await page.mouse.wheel(0, 700);
    await page.keyboard.up("Control");
    await expect.poll(async () => (await readCandles(page)).bars, { message: "a pinch zooms out", timeout: 10_000 }).toBeGreaterThan(zoomed.bars);
    const pinched = await readCandles(page);
    await settle();
    const afterPinch = await readCandles(page);
    // A new bar can bring one more candle in at the edge of a wide view, or push one out.
    expect(Math.abs(afterPinch.bars - pinched.bars), "the next bar leaves the pinch alone").toBeLessThanOrEqual(Math.ceil(pinched.bars * 0.05));
    expect(afterPinch.right, "...and the view").toBeCloseTo(pinched.right, 1);
  });
}
