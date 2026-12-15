import type { Locator, Page } from "@playwright/test";
import { stepBar } from "./clock-helpers";
import { expect, prepareDesk, test } from "./helpers";
import { startLane } from "./lane-helpers";

// Her own lines on the replay chart: a Draw toggle, a tool strip (Trend line, Horizontal line, Rectangle, Erase, Clear all) and a Show drawings toggle. A drawing is
// a sketch anchored in (time, price) and kept in this browser by lane and name. The stub day is TSLA on Fri 2026-09-25 from 09:30 ET, at one-minute bars.

const drawing = (page: Page) => page.getByRole("button", { name: "Draw", exact: true });
const showDrawings = (page: Page) => page.getByRole("button", { name: "Show drawings" });
const tool = (page: Page, name: string) => page.getByRole("radio", { name });
const plot = (page: Page) => page.locator("section[aria-label='TSLA 1m market chart'] canvas").first();

/** How many pixels of the chart's canvases are the drawings' grey (the muted colour; the grid is darker, candles and lines are coloured; an anti-aliased edge keeps the colour and loses alpha). It moves when a line is drawn or hidden. */
const grey = (page: Page) => page.locator("section[aria-label='TSLA 1m market chart']").evaluate((section) => {
  let count = 0;
  for (const canvas of section.querySelectorAll("canvas")) {
    const { width, height } = canvas;
    const data = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
    for (let at = 0; at < data.length; at += 4) {
      const [r, g, b, a] = [data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!];
      if (a > 60 && r >= 120 && r <= 190 && Math.abs(r - g) < 10 && Math.abs(g - b) < 10) count += 1;
    }
  }
  return count;
});
/** A fingerprint of every pixel of the chart: it changes when the chart pans, zooms or paints something new. */
const fingerprint = (page: Page) => page.locator("section[aria-label='TSLA 1m market chart']").evaluate((section) => {
  let hash = 0;
  for (const canvas of section.querySelectorAll("canvas")) {
    const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let at = 0; at < data.length; at += 4) hash = (hash * 31 + data[at]! + data[at + 1]! * 7 + data[at + 2]! * 13) | 0;
  }
  return hash;
});
const stored = async (page: Page) => page.evaluate(() => {
  const key = Object.keys(localStorage).find((name) => name.startsWith("desk.replayDrawings."));
  return key === undefined ? null : JSON.parse(localStorage.getItem(key)!);
});
const count = async (page: Page) => (await stored(page))?.items.length ?? 0;
/** At rest: the pointer off the chart, so no crosshair is painted. */
const settle = async (page: Page) => {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(250);
};
const area = async (locator: Locator) => (await locator.boundingBox())!;

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const box = await area(plot(page));
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 8 });
  await page.mouse.up();
}
async function click(page: Page, at: [number, number]) {
  const box = await area(plot(page));
  await page.mouse.click(box.x + box.width * at[0], box.y + box.height * at[1]);
}

test.describe("Practice replay chart: drawings", () => {
  test.beforeEach(async ({ context, page }) => {
    await prepareDesk(context);
    await startLane(page, context);
    await stepBar(page, 4);
    await settle(page);
  });

  test("Draw on, draw a trend line, reload: it is still there, drawn, and Draw is off", async ({ page }) => {
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("group", { name: "Drawing tools" })).toHaveCount(0);
    const bare = await grey(page);

    await drawing(page).click();
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Drawing tools" })).toBeVisible();
    await expect(tool(page, "Trend line")).toBeChecked();
    await drag(page, [0.2, 0.3], [0.6, 0.55]);
    await expect.poll(() => count(page)).toBe(1);
    await settle(page);
    expect(await grey(page)).toBeGreaterThan(bare + 100);
    const line = (await stored(page)).items[0];
    expect(line.kind).toBe("trend");
    expect(Object.values({ ...line.a, ...line.b }).every((value) => typeof value === "number")).toBe(true);

    await page.reload();
    await expect(page.getByRole("heading", { name: "TSLA", level: 1 })).toBeVisible();
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "false");
    await expect(showDrawings(page)).toHaveAttribute("aria-pressed", "true");
    expect(await count(page)).toBe(1);
    // The chart opens in its first view, not the one it had: the line is told from the same chart with the drawings hidden.
    await settle(page);
    const reloaded = await grey(page);
    await showDrawings(page).click();
    await settle(page);
    expect(reloaded).toBeGreaterThan((await grey(page)) + 100);
  });

  test("Draw off: a drag pans the chart. Draw on: the same drag draws and the chart stays where it is", async ({ page }) => {
    const before = await fingerprint(page);
    await drag(page, [0.3, 0.5], [0.6, 0.5]);
    await settle(page);
    expect(await fingerprint(page), "Draw off: the drag panned").not.toBe(before);
    expect(await count(page)).toBe(0);

    // Back where it was (a drag the other way), then the same drag with Draw on.
    await drag(page, [0.6, 0.5], [0.3, 0.5]);
    await settle(page);
    const home = await fingerprint(page);
    await drawing(page).click();
    await drag(page, [0.3, 0.5], [0.6, 0.5]);
    await expect.poll(() => count(page)).toBe(1);
    await drawing(page).click(); // Draw off and hide: what is left is the chart alone
    await showDrawings(page).click();
    await settle(page);
    expect(await fingerprint(page), "Draw on: the drag drew, the chart did not pan").toBe(home);
  });

  test("Show drawings hides them without deleting, and Draw brings them back", async ({ page }) => {
    const bare = await grey(page);
    await drawing(page).click();
    await tool(page, "Horizontal line").click();
    await click(page, [0.4, 0.4]);
    await expect.poll(() => count(page)).toBe(1);
    await drawing(page).click();
    await settle(page);
    const drawn = await grey(page);
    expect(drawn).toBeGreaterThan(bare + 100);

    await showDrawings(page).click();
    await expect(showDrawings(page)).toHaveAttribute("aria-pressed", "false");
    await settle(page);
    expect(await grey(page)).toBe(bare);
    expect(await count(page), "hidden, not deleted").toBe(1);
    expect((await stored(page)).shown).toBe(false);

    await showDrawings(page).click();
    await settle(page);
    expect(await grey(page)).toBe(drawn);

    await showDrawings(page).click(); // hide, then Draw turns them back on
    await drawing(page).click();
    await expect(showDrawings(page)).toHaveAttribute("aria-pressed", "true");
  });

  test("a rectangle, a click-and-click line, Erase and Clear all", async ({ page }) => {
    await drawing(page).click();
    await tool(page, "Rectangle").click();
    await drag(page, [0.15, 0.2], [0.35, 0.4]);
    await tool(page, "Trend line").click();
    await click(page, [0.45, 0.6]); // the first corner
    await click(page, [0.8, 0.7]); // the second
    await tool(page, "Horizontal line").click();
    await click(page, [0.5, 0.85]);
    await expect.poll(() => count(page)).toBe(3);
    expect((await stored(page)).items.map((item: { kind: string }) => item.kind)).toEqual(["rect", "trend", "hline"]);

    // Erase takes the drawing under the press, and only that one.
    await tool(page, "Erase").click();
    await click(page, [0.5, 0.85]);
    await expect.poll(() => count(page)).toBe(2);
    await click(page, [0.25, 0.3]); // inside the rectangle
    await expect.poll(() => count(page)).toBe(1);
    await click(page, [0.3, 0.95]); // nothing there
    expect(await count(page)).toBe(1);

    await tool(page, "Rectangle").click();
    await drag(page, [0.15, 0.2], [0.35, 0.4]);
    await expect.poll(() => count(page)).toBe(2);
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect.poll(() => count(page)).toBe(0);
    await expect(page.getByRole("button", { name: "Clear all" })).toBeDisabled();
    await settle(page);

    // Escape leaves Draw (and with it the strip); it is the one key.
    await page.keyboard.press("Escape");
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("group", { name: "Drawing tools" })).toHaveCount(0);
  });

  test("a drawing prints no date or time: nothing in the chart's text changes and the store holds numbers only", async ({ page }) => {
    const readout = () => page.locator("section[aria-label='TSLA 1m market chart']").innerText();
    const text = await readout();
    await drawing(page).click();
    await tool(page, "Rectangle").click();
    await drag(page, [0.2, 0.3], [0.5, 0.6]);
    await expect.poll(() => count(page)).toBe(1);
    await settle(page);
    expect(await readout(), "a drawing adds no text to the chart").toBe(text);
    const json = JSON.stringify(await stored(page));
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}|AM|PM/);
  });
});
