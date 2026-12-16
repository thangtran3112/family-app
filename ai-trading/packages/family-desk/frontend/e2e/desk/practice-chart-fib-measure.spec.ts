import type { Locator, Page } from "@playwright/test";
import { stepBar } from "./clock-helpers";
import { expect, prepareDesk, test } from "./helpers";
import { DAY, ET_OFFSET, jumpByApi } from "./hub-helpers";
import { startLane } from "./lane-helpers";

// The Fibonacci and measure tools of the drawing engine: each is drawn with a real mouse, selected, moved, resized by a grip, restyled, kept over a reload and
// over a switch from 5m to 15m. Positions are fractions of the plot canvas; a point is placed on the nearest bar, so a press on a line is within a few px of it.

type Fraction = [number, number];
type Case = { name: string; kind: string; group: string; points: Fraction[]; /** A point on the drawing's body, to move it by. */ body: Fraction };
const CASES: Case[] = [
  { name: "Fib retracement", kind: "fibRetracement", group: "Fibonacci", points: [[0.2, 0.25], [0.4, 0.5]], body: [0.3, 0.25] },
  { name: "Trend-based fib extension", kind: "fibExtension", group: "Fibonacci", points: [[0.15, 0.5], [0.3, 0.25], [0.45, 0.4]], body: [0.375, 0.4] },
  { name: "Fib channel", kind: "fibChannel", group: "Fibonacci", points: [[0.15, 0.55], [0.4, 0.4], [0.35, 0.2]], body: [0.275, 0.475] },
  { name: "Fib time zones", kind: "fibTimeZones", group: "Fibonacci", points: [[0.1, 0.4], [0.2, 0.4]], body: [0.2, 0.6] },
  { name: "Fib speed resistance fan", kind: "fibFan", group: "Fibonacci", points: [[0.15, 0.55], [0.4, 0.3]], body: [0.275, 0.425] },
  { name: "Price range", kind: "priceRange", group: "Measure", points: [[0.25, 0.25], [0.5, 0.5]], body: [0.375, 0.375] },
  { name: "Date range", kind: "dateRange", group: "Measure", points: [[0.25, 0.3], [0.5, 0.3]], body: [0.375, 0.55] },
  { name: "Date and price range", kind: "dateAndPriceRange", group: "Measure", points: [[0.25, 0.25], [0.5, 0.5]], body: [0.375, 0.375] },
];

const drawing = (page: Page) => page.getByRole("button", { name: "Draw", exact: true });
const showDrawings = (page: Page) => page.getByRole("button", { name: "Show drawings" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const CHART = "section[aria-label^='TSLA '][aria-label$='market chart']";
const plot = (page: Page) => page.locator(`${CHART} canvas`).first();
const interval = (page: Page, name: "5m" | "15m") => page.getByRole("group", { name: "Chart interval" }).getByRole("button", { name, exact: true });
const area = async (locator: Locator) => (await locator.boundingBox())!;
const settle = async (page: Page) => {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(250);
};
/** A fingerprint of every pixel of the chart. */
const fingerprint = (page: Page) => page.locator(CHART).evaluate((section) => {
  let hash = 0;
  for (const canvas of section.querySelectorAll("canvas")) {
    const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let at = 0; at < data.length; at += 4) hash = (hash * 31 + data[at]! + data[at + 1]! * 7 + data[at + 2]! * 13) | 0;
  }
  return hash;
});
/** The drawings are on the chart: the chart with them shown is not the chart with them hidden. Leaves them shown. */
const expectPainted = async (page: Page) => {
  await settle(page);
  const shown = await fingerprint(page);
  await showDrawings(page).click();
  await settle(page);
  const hidden = await fingerprint(page);
  await showDrawings(page).click();
  await expect(showDrawings(page)).toHaveAttribute("aria-pressed", "true");
  expect(shown, "the drawing is painted").not.toBe(hidden);
};
type Stored = { id: string; kind: string; points: Array<{ t: number; p: number }>; style: Record<string, unknown> };
const items = async (page: Page): Promise<Stored[]> => page.evaluate(() => {
  const key = Object.keys(localStorage).find((name) => name.startsWith("desk.replayDrawings."));
  return key === undefined ? [] : JSON.parse(localStorage.getItem(key)!).items;
});
const count = async (page: Page) => (await items(page)).length;

const at = async (page: Page, [x, y]: Fraction) => {
  const box = await area(plot(page));
  return { x: box.x + box.width * x, y: box.y + box.height * y };
};
async function drag(page: Page, from: Fraction, to: Fraction) {
  const a = await at(page, from);
  const b = await at(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}
const click = async (page: Page, point: Fraction) => {
  const b = await at(page, point);
  await page.mouse.click(b.x, b.y);
};
const shift = ([x, y]: Fraction, by: Fraction): Fraction => [x + by[0], y + by[1]];
/** Picks a tool from its group's flyout (the column is folded behind one button in a small plot). */
const tool = async (page: Page, name: string, group: string) => {
  const fold = button(page, "Drawing tools");
  if (await fold.isVisible()) await fold.click();
  await button(page, group).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
};

test.describe("Practice replay chart: Fibonacci and measure tools", () => {
  test.beforeEach(async ({ context, page }) => {
    await prepareDesk(context);
    const lane = await startLane(page, context);
    await stepBar(page, 4);
    await jumpByApi(context, lane.threadId, `${DAY}T10:00:00${ET_OFFSET}`);
    await expect(page.getByTestId("thread-clock-time")).toContainText("10:00:00 AM");
    await settle(page);
  });

  test("the flyouts list the Fibonacci and the measure tools, with their icons", async ({ page }) => {
    await drawing(page).click();
    for (const [group, names] of [["Fibonacci", CASES.filter((c) => c.group === "Fibonacci").map((c) => c.name)], ["Measure", CASES.filter((c) => c.group === "Measure").map((c) => c.name)]] as const) {
      const fold = button(page, "Drawing tools");
      if (await fold.isVisible()) await fold.click();
      await button(page, group).click();
      const menu = page.getByRole("menu", { name: `${group} tools` });
      await expect(menu.getByRole("menuitemradio")).toHaveText(names.map((name) => new RegExp(`^${name}$`)));
      for (const item of await menu.getByRole("menuitemradio").all()) await expect(item.locator("svg")).toHaveCount(1);
      await page.screenshot({ path: test.info().outputPath(`flyout-${group.toLowerCase()}.png`) });
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
  });

  for (const c of CASES) {
    test(`${c.name}: draw, select, move, resize by a grip, restyle, reload, 5m to 15m`, async ({ page }) => {
      await drawing(page).click();
      await tool(page, c.name, c.group);
      await drag(page, c.points[0]!, c.points[1]!);
      for (const point of c.points.slice(2)) await click(page, point);
      await expect.poll(() => count(page)).toBe(1);
      const [drawn] = await items(page);
      expect(drawn!.kind).toBe(c.kind);
      expect(drawn!.points).toHaveLength(c.points.length);
      await expect(page.getByRole("toolbar", { name: "Drawing style" }), "a new drawing is selected, with its style bar").toBeVisible();
      await expectPainted(page);
      await page.screenshot({ path: test.info().outputPath(`${c.kind}.png`) });

      // Move: carry it by a point of its body.
      const by: Fraction = [0.08, 0.08];
      await drag(page, c.body, shift(c.body, by));
      await expect.poll(async () => (await items(page))[0]!.points[0]!.t).not.toBe(drawn!.points[0]!.t);
      const moved = (await items(page))[0]!;
      expect(moved.points[0]!.p, "the whole drawing moved down").toBeLessThan(drawn!.points[0]!.p);

      // Resize: take the second point's grip and carry it on.
      const grip = shift(c.points[1]!, by);
      await drag(page, grip, shift(grip, [0.05, 0.05]));
      await expect.poll(async () => (await items(page))[0]!.points[1]!.t).not.toBe(moved.points[1]!.t);
      const resized = (await items(page))[0]!;
      expect(resized.points[0], "the grip moved its own point only").toEqual(moved.points[0]);
      if (c.points.length === 3) expect(resized.points[2]).toEqual(moved.points[2]);

      // Restyle: colour and width.
      await button(page, "Line colour").click();
      await button(page, "Line Amber").click();
      await button(page, "Line width").click();
      await button(page, "Width 3").click();
      await expect.poll(async () => (await items(page))[0]!.style).toMatchObject({ color: "#FFB020", width: 3 });
      await expectPainted(page);
      const anchors = (await items(page))[0]!.points;

      await page.reload();
      await expect(page.getByRole("heading", { name: "TSLA", level: 1 })).toBeVisible();
      expect(await count(page)).toBe(1);
      await expectPainted(page);

      await interval(page, "5m").click();
      await expect(page.locator("section[aria-label='TSLA 5m market chart']")).toBeVisible();
      await expectPainted(page);
      await interval(page, "15m").click();
      await expect(page.locator("section[aria-label='TSLA 15m market chart']")).toBeVisible();
      await expectPainted(page);
      expect((await items(page))[0]!.points, "an interval switch leaves the anchors as they were").toEqual(anchors);
    });
  }
});
