import type { Locator, Page } from "@playwright/test";
import { stepBar } from "./clock-helpers";
import { expect, openDesk, prepareDesk, test } from "./helpers";
import { createThreadByApi, openLaneByApi } from "./hub-helpers";

// A replay chart draws a hairline and a date chip at each New York day change (`DaySeparatorPrimitive`), whatever the library's own day ticks print. The
// separators are canvas, so the chart's container carries how many the last paint drew (`data-day-separators`). The stub's 5m lane on XOM has ten sessions
// of lookback and the session opens at 9:30 ET; the first bar of today (04:00 ET) is the newest boundary.

const SYMBOL = "XOM"; // a name no other spec opens on its own: the server keeps the prepared bars of every name it has served

/** The stub serves one September (daylight time) day: every timestamp of the feed moves 77 days and an hour on, to a December day (standard time, where the library's own day tick falls at 7 PM ET and every tick read "07:00 PM"). */
const SHIFT_MS = (77 * 24 + 1) * 3600_000;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const shifted = (value: unknown): unknown =>
  typeof value === "string" && ISO.test(value) ? new Date(Date.parse(value) + SHIFT_MS).toISOString()
    : Array.isArray(value) ? value.map(shifted)
      : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shifted(item)]))
        : value;

const count = async (container: Locator): Promise<number | null> => {
  const value = await container.getAttribute("data-day-separators");
  return value === null ? null : Number(value);
};

async function wheel(page: Page, deltaY: number, ticks: number, ctrl = false) {
  if (ctrl) await page.keyboard.down("Control");
  for (let tick = 0; tick < ticks; tick += 1) await page.mouse.wheel(0, deltaY);
  if (ctrl) await page.keyboard.up("Control");
}

test("a 5m replay chart draws one separator per New York day change in view, and the count follows zoom and pan", async ({ page, context }) => {
  test.setTimeout(240_000);
  await prepareDesk(context);
  const threadId = await createThreadByApi(context, { interval: "5m" });
  const sessionId = await openLaneByApi(context, threadId, SYMBOL);
  await openDesk(page, `/practice/replay?id=${sessionId}`);
  await expect(page.getByRole("heading", { name: SYMBOL, level: 1 })).toBeVisible();
  await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
  await stepBar(page, 2);

  const container = page.locator("section[aria-label$='market chart'] [data-day-separators]");
  await expect(container, "the chart reports its separators").toHaveCount(1);
  const plot = (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;
  const x = plot.x + plot.width * 0.8; // over the newest bars: a zoom about the cursor keeps them in view
  const y = plot.y + plot.height / 3;
  await page.mouse.move(x, y);

  // Zoomed in on the newest bars: today's 04:00 is behind the view, so none is drawn.
  await wheel(page, -400, 12);
  await expect.poll(() => count(container), { message: "zoomed in on the newest bars, no day change is in view", timeout: 15_000 }).toBe(0);

  // Panned back in time (a drag to the right) until today's 04:00 comes into view: one separator, and it goes again when the view is dragged back.
  const drag = async (dx: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 12 });
    await page.mouse.up();
  };
  for (let drags = 0; drags < 12 && (await count(container)) === 0; drags += 1) await drag(plot.width * 0.5);
  await expect.poll(() => count(container), { message: "panned back, today's first bar brings its separator into view", timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  for (let drags = 0; drags < 12 && (await count(container)) !== 0; drags += 1) await drag(-plot.width * 0.5);
  await expect.poll(() => count(container), { message: "panned forward again, it leaves the view", timeout: 15_000 }).toBe(0);

  // A new bar leaves the count alone while no day change is in view.
  await stepBar(page);
  await expect.poll(() => count(container), { timeout: 5_000 }).toBe(0);

  // Zoomed out a tick at a time (the pinch has no floor: far enough and the bars are a sliver at the left edge): the lookback's day changes come into view.
  let seen = 0;
  for (let tick = 0; tick < 14 && seen < 3; tick += 1) {
    await wheel(page, 700, 1, true);
    await page.waitForTimeout(300);
    seen = Math.max(seen, (await count(container)) ?? 0);
  }
  expect(seen, "zoomed out, several day changes are in view").toBeGreaterThanOrEqual(3);
});

test("on standard time, where the library's day ticks all read 07:00 PM, a 15m chart still has a separator at every day change", async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.route(/\/replay\/sessions\/\d+\/(feed|advance)/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: shifted(await response.json()) });
  });
  await prepareDesk(context);
  const threadId = await createThreadByApi(context, { interval: "15m" });
  const sessionId = await openLaneByApi(context, threadId, SYMBOL);
  await openDesk(page, `/practice/replay?id=${sessionId}`);
  await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
  await stepBar(page, 2);

  const container = page.locator("section[aria-label$='market chart'] [data-day-separators]");
  const plot = (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;
  await page.mouse.move(plot.x + plot.width * 0.8, plot.y + plot.height / 3);
  let seen = 0;
  for (let tick = 0; tick < 14 && seen < 5; tick += 1) {
    await wheel(page, 700, 1, true);
    await page.waitForTimeout(300);
    seen = Math.max(seen, (await count(container)) ?? 0);
  }
  expect(seen, "zoomed out, every day change of the lookback is drawn").toBeGreaterThanOrEqual(5);
});
