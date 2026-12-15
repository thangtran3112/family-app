import type { BrowserContext, Page } from "@playwright/test";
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
  columns: number[];
};

/** The same view: the first candle column in the same place (a slide of a bar moves it, even in a wide view) and nearly all the columns of the smaller list in the other (a new bar can rescale the price axis, and a tiny candle in the lookback then comes or goes). */
function sameView(a: Candles, b: Candles): boolean {
  if (a.columns.length === 0 || b.columns.length === 0) return false; // no candle read at all (the chart is blank or mid-draw) is no view
  const [small, large] = a.columns.length <= b.columns.length ? [a.columns, b.columns] : [b.columns, a.columns];
  const inLarge = new Set(large);
  return Math.abs(a.columns[0]! - b.columns[0]!) <= 1 && small.filter((x) => inLarge.has(x)).length >= small.length * 0.85;
}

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
    return { right: right < 0 ? -1 : right / width, bars, columns };
  }, [chartPalette.up, chartPalette.down]);
}

/** The bars the chart has, from its data table's summary (the table is closed: the count is in the summary). */
async function sourceBars(page: Page): Promise<number> {
  const summary = (await page.locator("summary", { hasText: "Chart data table" }).first().textContent()) ?? "";
  const count = /(\d+) source bars/.exec(summary)?.[1];
  if (count === undefined) throw new Error(`the chart data table's summary has no bar count: "${summary}"`);
  return Number(count);
}

/** Waits until the canvas has stopped changing (two reads 300 ms apart agree): a new bar has been drawn, or has left the view alone. */
async function drawn(page: Page): Promise<void> {
  let last = await readCandles(page);
  await expect.poll(async () => {
    await page.waitForTimeout(300);
    const now = await readCandles(page);
    const still = now.columns.length > 0 && now.right === last.right && now.columns.join() === last.columns.join();
    last = now;
    return still;
  }, { message: "the chart is drawn", timeout: 10_000 }).toBe(true);
}

for (const clock of ["paused", "running at 10x"] as const) {
  test(`a replay chart can be dragged and zoomed, and a new bar leaves the view where she put it, clock ${clock}`, async ({ page, context }) => {
    test.setTimeout(clock === "paused" ? 300_000 : 900_000);
    await prepareDesk(context);
    const threadId = await createThreadByApi(context, { interval: "5m" });
    const sessionId = await openLaneByApi(context, threadId, SYMBOL);
    await openDesk(page, `/practice/replay?id=${sessionId}`);
    await expect(page.getByRole("heading", { name: SYMBOL, level: 1 })).toBeVisible();
    await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
    await stepBar(page, 2);
    if (clock === "running at 10x") await playByApi(context, threadId, 10);
    // The clock is on the server: a paused one needs its bars stepped, a running one brings a bar every 30 s at 10x (5m): wait for a real one, not a fixed time.
    const settle = async () => {
      if (clock === "paused") await stepBar(page);
      else {
        const before = await sourceBars(page);
        await expect.poll(() => sourceBars(page), { message: "the running clock reveals a new bar", timeout: 90_000, intervals: [1_000] }).toBeGreaterThan(before);
      }
      await drawn(page);
    };
    /** The view must be where it was: the same candle columns in view after the next bar (a zoom changes them too). */
    const staysPut = async (what: string, before: Candles) => {
      await settle();
      const after = await readCandles(page);
      expect(sameView(after, before), `${what}: the next bar leaves the view where it was`).toBe(true);
    };
    const moved = async (message: string, change: (now: Candles) => boolean, then?: Candles) => {
      await expect.poll(async () => { const now = await readCandles(page); return now.columns.length > 0 && change(now); }, { message, timeout: 10_000 }).toBe(true);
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
    const ahead = await moved("drag left pans toward the blank space", (now) => !sameView(now, before));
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
    const pinched = await moved("a pinch zooms out", (now) => !sameView(now, zoomed));
    await staysPut("pinch", pinched);
  });
}

test("a view dragged back to the newest bar a little short of its place resumes the follow; one left far short shows Latest, which resumes it (F3)", async ({ page, context }) => {
  test.setTimeout(300_000);
  await prepareDesk(context);
  const threadId = await createThreadByApi(context, { interval: "5m" });
  const sessionId = await openLaneByApi(context, threadId, SYMBOL);
  await openDesk(page, `/practice/replay?id=${sessionId}`);
  await expect(page.getByRole("heading", { name: SYMBOL, level: 1 })).toBeVisible();
  await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
  await stepBar(page, 2);
  const latest = page.getByRole("button", { name: "Latest", exact: true });
  const plot = (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;
  await expect.poll(async () => (await readCandles(page)).right, { message: "following: the newest candle is near the right edge", timeout: 20_000 }).toBeGreaterThan(0.8);
  await drawn(page);
  const home = (await readCandles(page)).right;
  await expect(latest, "following: no Latest button").toBeHidden();

  const drag = async (dx: number) => {
    const from = plot.x + plot.width * (dx < 0 ? 0.7 : 0.3);
    const y = plot.y + plot.height / 3;
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move(from + dx, y, { steps: 12 });
    await page.mouse.up();
    await drawn(page);
  };

  // Drag 100 px toward the blank space and back, but 40 px short: no hand lands within 3 px of the old place. The next bars still follow. The resume
  // window is 50 px whatever the plot's width or the zoom, so the distances are px too and hold at 1180 and 1440.
  await drag(-100);
  await expect(latest, "parked: Latest shows").toBeVisible();
  await expect(latest, "a control, not a shortcut").not.toHaveAttribute("aria-keyshortcuts", /.+/);
  await drag(60);
  await stepBar(page, 3);
  await drawn(page);
  const slipped = await readCandles(page);
  expect(Math.abs(slipped.right - home), "40 px short: the next bar put the newest candle back at its place").toBeLessThan(0.02);
  await expect(latest, "following again: no Latest button").toBeHidden();

  // Drag 200 px away and back 100 px: the view is parked well short of the newest bar. The newest candle stays in the plot and Latest shows.
  await drag(-200);
  await drag(100);
  const short = await readCandles(page);
  await stepBar(page, 3);
  await drawn(page);
  const after = await readCandles(page);
  expect(after.right, "parked: the newest candle stays inside the plot").toBeLessThan(0.999);
  expect(after.right, "parked: the newest candle crept right").toBeGreaterThan(short.right);
  await expect(latest, "parked: Latest shows").toBeVisible();
  await latest.click();
  await expect(latest, "Latest resumes the follow").toBeHidden();
  await drawn(page);
  expect(Math.abs((await readCandles(page)).right - home)).toBeLessThan(0.02);
  await stepBar(page);
  await drawn(page);
  expect(Math.abs((await readCandles(page)).right - home), "the next bar goes with the view").toBeLessThan(0.02);

  // Away and back to within 3 px: following again and the stray is forgotten. A small drag after it is hers, and the next bar leaves it where it is.
  await drag(-100);
  await expect(latest, "away: Latest shows").toBeVisible();
  await drag(100);
  await expect(latest, "back at the place: following, no Latest").toBeHidden();
  await drag(30);
  await expect(latest, "a small drag: parked, Latest shows").toBeVisible();
  const hers = await readCandles(page);
  await stepBar(page, 3);
  await drawn(page);
  expect(sameView(hers, await readCandles(page)), "the next bar leaves her small drag where it is").toBe(true);
  await expect(latest, "still parked").toBeVisible();

  // Latest from the keyboard: the button goes, and focus does not fall to the page.
  await latest.focus();
  await page.keyboard.press("Enter");
  await expect(latest, "Enter on Latest resumes the follow").toBeHidden();
  expect(await page.evaluate(() => document.activeElement === document.body), "focus did not fall to the page").toBe(false);
});

const plotBox = async (page: Page) => (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;

/** A drag `dx` px across the plot, from 30% of its width (70% for a drag left), then until the canvas stops changing. */
async function dragPlot(page: Page, dx: number) {
  const plot = await plotBox(page);
  const from = plot.x + plot.width * (dx < 0 ? 0.7 : 0.3);
  const y = plot.y + plot.height / 3;
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(from + dx, y, { steps: 12 });
  await page.mouse.up();
  await drawn(page);
}

/** Switches the chart's candle interval, and waits for the new feed and its drawing. */
async function switchInterval(page: Page, name: "5m" | "15m") {
  const fed = page.waitForResponse(/\/replay\/sessions\/\d+\/feed/);
  await page.getByRole("group", { name: "Chart interval" }).getByRole("button", { name, exact: true }).click();
  expect((await fed).ok()).toBeTruthy();
  await expect(page.getByRole("group", { name: "Chart interval" }).getByRole("button", { name, exact: true, pressed: true })).toBeVisible();
  await drawn(page);
}

/** A 5m lane on XOM, two bars in and following the newest bar, dragged 40% of the plot toward the blank: 30 bars or more out, so the view is strayed. */
async function strayedOn5m(page: Page, context: BrowserContext) {
  await prepareDesk(context);
  const threadId = await createThreadByApi(context, { interval: "5m" });
  const sessionId = await openLaneByApi(context, threadId, SYMBOL);
  await openDesk(page, `/practice/replay?id=${sessionId}`);
  await expect(page.getByRole("heading", { name: SYMBOL, level: 1 })).toBeVisible();
  await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
  await stepBar(page, 2);
  await expect.poll(async () => (await readCandles(page)).right, { message: "following: the newest candle is near the right edge", timeout: 20_000 }).toBeGreaterThan(0.8);
  await drawn(page);
  const latest = page.getByRole("button", { name: "Latest", exact: true });
  await expect(latest, "following: no Latest button").toBeHidden();
  await dragPlot(page, -(await plotBox(page)).width * 0.4);
  await expect(latest, "strayed: Latest shows").toBeVisible();
  return { threadId, latest };
}

/** Moves the clock until the chart holds a bar it did not hold before: a new bar, or the first session bar of a chart waiting before the open. */
async function stepUntilNewBar(page: Page) {
  const bars = await sourceBars(page);
  for (let step = 0; step < 4; step += 1) {
    await stepBar(page);
    await drawn(page);
    if ((await sourceBars(page)) > bars) return;
  }
  throw new Error(`the chart still holds ${bars} bars after four steps of the clock`);
}

// The clock is at 9:40 after two 5m bars. A 15m switch here finds the first 15m session bar already on the chart (a 30 px drag leaves Latest shown), so
// the view does not wait; the fit still puts a following view at the newest bar and clears the stray. The wait itself is covered by the node test.
test("an interval switch while strayed puts the view back: Latest hides, and the next bars keep the newest candle in place (F3)", async ({ page, context }) => {
  test.setTimeout(300_000);
  const { latest } = await strayedOn5m(page, context);
  await switchInterval(page, "15m");
  await expect(latest, "the switch puts the view back: no Latest button").toBeHidden();
  await stepUntilNewBar(page);
  const first = await readCandles(page);
  await stepBar(page);
  await drawn(page);
  expect(Math.abs((await readCandles(page)).right - first.right), "following: the next bar leaves the newest candle in place").toBeLessThan(0.02);
  await expect(latest, "following again: no Latest button").toBeHidden();
});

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

test("a view zoomed in to a few bars at the right edge keeps its newest bar in view as the clock moves", async ({ page, context }) => {
  test.setTimeout(240_000);
  await prepareDesk(context);
  const threadId = await createThreadByApi(context, { interval: "5m" });
  const sessionId = await openLaneByApi(context, threadId, SYMBOL);
  await openDesk(page, `/practice/replay?id=${sessionId}`);
  await expect(page.getByRole("heading", { name: SYMBOL, level: 1 })).toBeVisible();
  await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
  await stepBar(page, 2);
  const plot = (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;
  await expect.poll(async () => (await readCandles(page)).right, { timeout: 20_000 }).toBeGreaterThan(0.8);

  // The library keeps two bars on screen, so a view zoomed in that far can hold the newest bar no further than (bars in view - 2) slots from its right edge, not 10:
  // the view is still parked at the newest bar and goes with it. Zoomed in about the right edge to 3 to 5 bars, the newest candle sits well inside the plot
  // (about 0.3 of its width), and stays there with each bar the clock reveals. A view that did not follow keeps its
  // right edge and the newest bar leaves it one slot at a time: the rightmost candle is then the old edge bar, at the right edge of the plot (0.95).
  await page.mouse.move(plot.x + plot.width - 5, plot.y + plot.height / 3);
  // 29 notches of the wheel take the 88 slots of the first view to 5.5: the offset the library holds is then 3.55 slots, and the newest candle sits at about 0.3 of the plot.
  for (let tick = 0; tick < 29; tick += 1) await page.mouse.wheel(0, -400);
  await page.waitForTimeout(300);
  await drawn(page);
  const zoomed = await readCandles(page);
  expect(zoomed.right, "the newest candle is inside the plot, not at its right edge").toBeLessThan(0.6);
  expect(zoomed.right).toBeGreaterThan(0.1);
  for (let bar = 1; bar <= 3; bar += 1) {
    await stepBar(page);
    await drawn(page);
    expect(Math.abs((await readCandles(page)).right - zoomed.right), `bar ${bar}: the newest candle stays where it was`).toBeLessThan(0.03);
  }
});
