import type { Locator, Page } from "@playwright/test";
import { stepBar } from "./clock-helpers";
import { expect, openDesk, prepareDesk, test } from "./helpers";
import { DAY, ET_OFFSET, clockByApi, jumpByApi, playByApi, replayRail } from "./hub-helpers";
import { openTicket, startLane } from "./lane-helpers";

// Her own drawings on the replay chart: a Draw toggle and a Show drawings toggle in the chart toolbar, a tool column inside the plot (Select, one button per tool
// group that opens a flyout, Magnet, Keep drawing), the actions beside Draw (Undo, Redo, Delete selected, Duplicate, Lock, Objects, Clear all) and a style bar over
// the selected drawing. A drawing is a sketch anchored in (time, price) and kept in this browser by lane and name. The stub day is TSLA on Fri 2026-09-25 from
// 09:30 ET, at one-minute bars.

const drawing = (page: Page) => page.getByRole("button", { name: "Draw", exact: true });
const showDrawings = (page: Page) => page.getByRole("button", { name: "Show drawings" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const GROUP_OF: Record<string, string> = { "Trend line": "Lines", Ray: "Lines", "Horizontal line": "Lines", "Vertical line": "Lines", Rectangle: "Shapes", Text: "Annotations" };
/** Picks a tool from its group's flyout (the column is folded behind one button in a small plot). */
const tool = async (page: Page, name: string) => {
  const fold = button(page, "Drawing tools");
  if (await fold.isVisible()) await fold.click();
  await button(page, GROUP_OF[name]!).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
};
const fullScreen = (page: Page) => page.getByRole("button", { name: "Full screen" });
const CHART = "section[aria-label^='TSLA '][aria-label$='market chart']"; // the chart of any interval: its section is named for it
const plot = (page: Page) => page.locator(`${CHART} canvas`).first();
const interval = (page: Page, name: "1m" | "5m" | "15m") => page.getByRole("group", { name: "Chart interval" }).getByRole("button", { name, exact: true });

/** The drawings' grey within `from` to `to` of each canvas's width (0 to 1 is all of it). */
const greyBetween = (page: Page, from: number, to: number) => page.locator(CHART).evaluate((section, [from, to]) => {
  let count = 0;
  for (const canvas of section.querySelectorAll("canvas")) {
    const { width, height } = canvas;
    const data = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
    for (let y = 0; y < height; y += 1) {
      for (let x = Math.floor(width * from); x < width * to; x += 1) {
        const at = (y * width + x) * 4;
        const [r, g, b, a] = [data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!];
        if (a > 60 && r >= 120 && r <= 190 && Math.abs(r - g) < 10 && Math.abs(g - b) < 10) count += 1;
      }
    }
  }
  return count;
}, [from, to] as const);
/** How many pixels of the chart's canvases are the drawings' grey (the muted colour; the grid is darker, candles and lines are coloured; an anti-aliased edge keeps the colour and loses alpha). It moves when a line is drawn or hidden. */
const grey = (page: Page) => greyBetween(page, 0, 1);
/** A fingerprint of every pixel of the chart: it changes when the chart pans, zooms or paints something new. */
const fingerprint = (page: Page) => page.locator(CHART).evaluate((section) => {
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
const items = async (page: Page): Promise<Array<{ id: string; kind: string; points: Array<{ t: number; p: number }>; style: Record<string, unknown>; locked?: boolean; hidden?: boolean; text?: string }>> => (await stored(page))?.items ?? [];
/** At rest: the pointer off the chart, so no crosshair is painted. */
const settle = async (page: Page) => {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(250);
};
/** How much of the chart's grey the drawings are: the grey with them shown, less the grey with them hidden (the chart itself is the same in both). Leaves them shown. */
const ink = async (page: Page, from = 0, to = 1) => {
  await settle(page);
  const shown = await greyBetween(page, from, to);
  await showDrawings(page).click();
  await settle(page);
  const hidden = await greyBetween(page, from, to);
  await showDrawings(page).click();
  await expect(showDrawings(page)).toHaveAttribute("aria-pressed", "true");
  return shown - hidden;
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
  let lane: { threadId: number; sessionId: number };
  test.beforeEach(async ({ context, page }) => {
    await prepareDesk(context);
    lane = await startLane(page, context);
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
    await tool(page, "Trend line");
    await drag(page, [0.2, 0.3], [0.6, 0.55]);
    await expect.poll(() => count(page)).toBe(1);
    await settle(page);
    expect(await grey(page)).toBeGreaterThan(bare + 100);
    const line = (await stored(page)).items[0];
    expect(line.kind).toBe("trend");
    expect(line.points).toHaveLength(2);
    expect(line.points.flatMap((point: { t: number; p: number }) => [point.t, point.p]).every((value: unknown) => typeof value === "number")).toBe(true);
    expect(line.style).toMatchObject({ width: 1, dash: "solid" });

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
    await tool(page, "Trend line");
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
    await tool(page, "Horizontal line");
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

  test("a rectangle, a click-and-click line, a horizontal line, then Clear all; Escape leaves Draw", async ({ page }) => {
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.15, 0.2], [0.35, 0.4]);
    await tool(page, "Trend line");
    await click(page, [0.45, 0.6]); // the first point
    await click(page, [0.8, 0.7]); // the second
    await tool(page, "Horizontal line");
    await click(page, [0.5, 0.85]);
    await expect.poll(() => count(page)).toBe(3);
    expect((await items(page)).map((item) => item.kind)).toEqual(["rect", "trend", "hline"]);

    await tool(page, "Rectangle");
    await drag(page, [0.15, 0.2], [0.35, 0.4]);
    await expect.poll(() => count(page)).toBe(4);
    await page.getByRole("button", { name: "Clear all" }).click();
    await expect.poll(() => count(page)).toBe(0);
    await expect(page.getByRole("button", { name: "Clear all" })).toBeDisabled();
    await expect(drawing(page), "Clear all turns itself off: focus goes to the Draw toggle, not the page").toBeFocused();
    await settle(page);

    // Escape leaves Draw (and with it the tool column); it is the one key.
    await page.keyboard.press("Escape");
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("group", { name: "Drawing tools" })).toHaveCount(0);
  });

  test("a tool stays on after a shape with Keep drawing, Escape cancels a shape half drawn, and a flyout takes Escape without leaving Draw", async ({ page }) => {
    await drawing(page).click();
    await button(page, "Lines").click();
    await expect(page.getByRole("menu", { name: "Lines tools" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "Lines tools" })).toHaveCount(0);
    await expect(drawing(page), "the flyout took the key").toHaveAttribute("aria-pressed", "true");

    await button(page, "Keep drawing").click();
    await tool(page, "Horizontal line");
    await click(page, [0.4, 0.3]);
    await click(page, [0.4, 0.6]);
    await expect.poll(() => count(page)).toBe(2);
    await button(page, "Keep drawing").click(); // off: one more, and the tool is spent
    await click(page, [0.4, 0.8]);
    await expect.poll(() => count(page)).toBe(3);
    await click(page, [0.4, 0.9]);
    expect(await count(page), "Select mode: a press on empty chart draws nothing").toBe(3);

    await tool(page, "Trend line");
    await click(page, [0.6, 0.4]); // the first point
    await page.keyboard.press("Escape");
    await expect(drawing(page), "Escape cancelled the shape and kept Draw").toHaveAttribute("aria-pressed", "true");
    await click(page, [0.7, 0.5]);
    expect(await count(page), "the cancelled shape's point is gone: this click starts a new one").toBe(3);
  });

  test("all six tools draw with a real mouse and are stored as points with a style", async ({ page }) => {
    await drawing(page).click();
    await tool(page, "Trend line");
    await drag(page, [0.15, 0.2], [0.35, 0.3]);
    await tool(page, "Ray");
    await drag(page, [0.15, 0.4], [0.3, 0.45]);
    await tool(page, "Horizontal line");
    await click(page, [0.5, 0.15]);
    await tool(page, "Vertical line");
    await click(page, [0.55, 0.5]);
    await tool(page, "Rectangle");
    await drag(page, [0.6, 0.25], [0.8, 0.5]);
    await tool(page, "Text");
    await click(page, [0.4, 0.8]);
    const input = page.getByRole("textbox", { name: "Drawing text" });
    await expect(input).toBeFocused();
    await input.fill("gap fill");
    await input.press("Enter");
    await expect.poll(() => count(page)).toBe(6);
    const drawn = await items(page);
    expect(drawn.map((item) => item.kind)).toEqual(["trend", "ray", "hline", "vline", "rect", "text"]);
    expect(drawn.map((item) => item.points.length)).toEqual([2, 2, 1, 1, 2, 1]);
    expect(drawn[5]!.text).toBe("gap fill");
    expect(drawn[4]!.style).toMatchObject({ fillOpacity: 0.12 });

    // Double-click edits the text again; an emptied text deletes the drawing.
    await button(page, "Select").click();
    const box = await area(plot(page));
    await page.mouse.dblclick(box.x + box.width * 0.4 + 10, box.y + box.height * 0.8 + 6);
    await expect(input).toBeFocused();
    await input.fill("second");
    await input.press("Enter");
    await expect.poll(async () => (await items(page)).find((item) => item.kind === "text")?.text).toBe("second");
    // Escape in the input drops the change and leaves Draw on.
    await page.mouse.dblclick(box.x + box.width * 0.4 + 10, box.y + box.height * 0.8 + 6);
    await input.fill("dropped");
    await input.press("Escape");
    await expect(input).toHaveCount(0);
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "true");
    expect((await items(page)).find((item) => item.kind === "text")?.text).toBe("second");
  });

  test("select, move, resize by a grip, restyle, undo and redo", async ({ page }) => {
    await drawing(page).click();
    await tool(page, "Trend line");
    await drag(page, [0.3, 0.3], [0.6, 0.5]);
    await expect.poll(() => count(page)).toBe(1);
    const [original] = await items(page);
    expect(await area(page.getByRole("toolbar", { name: "Drawing style" })), "a new drawing is selected, with its style bar").toBeTruthy();

    // Move: press the middle of the line and carry it.
    await drag(page, [0.45, 0.4], [0.55, 0.55]);
    await expect.poll(async () => (await items(page))[0]!.points[0]!.t).not.toBe(original!.points[0]!.t);
    const moved = (await items(page))[0]!;
    expect(moved.points[0]!.p).toBeLessThan(original!.points[0]!.p);
    expect(moved.points[1]!.p).toBeLessThan(original!.points[1]!.p);
    expect(moved.points[1]!.t - moved.points[0]!.t, "the whole line moved, its length stayed").toBeGreaterThan(0);

    // Resize: take the second end (where the line was drawn, carried by the move) and drag it.
    const box = await area(plot(page));
    const end = { x: box.x + box.width * 0.7, y: box.y + box.height * 0.65 };
    await page.mouse.move(end.x, end.y);
    await page.mouse.down();
    await page.mouse.move(end.x + 60, end.y + 40, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await items(page))[0]!.points[1]!.t).not.toBe(moved.points[1]!.t);
    const resized = (await items(page))[0]!;
    expect(resized.points[0], "the grip moved its own point only").toEqual(moved.points[0]);

    // Restyle: colour, width and dash, one at a time; extend right.
    await button(page, "Line colour").click();
    await button(page, "Line Amber").click();
    await button(page, "Line width").click();
    await button(page, "Width 3").click();
    await button(page, "Line style").click();
    await button(page, "Dashed").click();
    await button(page, "Extend right").click();
    await expect.poll(async () => (await items(page))[0]!.style).toMatchObject({ color: "#FFB020", width: 3, dash: "dashed", extendRight: true });

    // Undo walks back one change at a time; Redo forward again.
    await button(page, "Undo").click();
    await expect.poll(async () => (await items(page))[0]!.style).not.toHaveProperty("extendRight", true);
    await button(page, "Undo").click();
    await button(page, "Undo").click();
    await button(page, "Undo").click();
    await expect.poll(async () => (await items(page))[0]!.style).toMatchObject({ color: "#9B9BA1", width: 1, dash: "solid" });
    await button(page, "Undo").click();
    await expect.poll(async () => (await items(page))[0]!.points).toEqual(moved.points);
    await button(page, "Undo").click();
    await expect.poll(async () => (await items(page))[0]!.points).toEqual(original!.points);
    await button(page, "Undo").click();
    await expect.poll(() => count(page), "the last undo takes the drawing away").toBe(0);
    await expect(button(page, "Undo")).toBeDisabled();
    for (let step = 0; step < 3; step += 1) await button(page, "Redo").click();
    await expect.poll(async () => (await items(page))[0]?.points).toEqual(resized.points);
  });

  test("a locked drawing draws as it was and cannot be moved; delete selected and duplicate", async ({ page }) => {
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.3, 0.3], [0.5, 0.5]);
    await expect.poll(() => count(page)).toBe(1);
    await button(page, "Lock selected").click();
    await expect.poll(async () => (await items(page))[0]!.locked).toBe(true);
    const before = await items(page);
    await drag(page, [0.4, 0.4], [0.6, 0.6]); // the middle of the box
    await settle(page);
    expect(await items(page), "a locked drawing does not move").toEqual(before);
    await expect(button(page, "Unlock selected")).toBeVisible();
    await button(page, "Unlock selected").click();
    await expect.poll(async () => (await items(page))[0]!.locked).toBeUndefined();

    await button(page, "Duplicate selected").click();
    await expect.poll(() => count(page)).toBe(2);
    const [first, copy] = await items(page);
    expect(copy!.id).not.toBe(first!.id);
    expect(copy!.points, "the copy sits off its original").not.toEqual(first!.points);
    expect(copy!.style).toEqual(first!.style);

    await button(page, "Delete selected").click();
    await expect.poll(() => count(page), "the copy was the selected one").toBe(1);
    expect((await items(page))[0]!.id).toBe(first!.id);
    await expect(button(page, "Delete selected")).toBeDisabled();
    await click(page, [0.9, 0.9]); // empty chart deselects
    await expect(page.getByRole("toolbar", { name: "Drawing style" })).toHaveCount(0);
  });

  test("the Objects list selects, hides, locks and deletes", async ({ page }) => {
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.2, 0.2], [0.4, 0.4]);
    await tool(page, "Horizontal line");
    await click(page, [0.6, 0.7]);
    await expect.poll(() => count(page)).toBe(2);
    await button(page, "Objects").click();
    const list = page.getByRole("dialog", { name: "Objects" });
    await expect(list.getByRole("button", { name: "Select Horizontal line" })).toBeVisible();
    await list.getByRole("button", { name: "Select Rectangle" }).click();
    await expect(page.getByRole("toolbar", { name: "Drawing style" })).toBeVisible();
    await list.getByRole("button", { name: "Hide Rectangle" }).click();
    await expect.poll(async () => (await items(page)).find((item) => item.kind === "rect")?.hidden).toBe(true);
    await expect(page.getByRole("toolbar", { name: "Drawing style" }), "a hidden drawing is not selected").toHaveCount(0);
    await list.getByRole("button", { name: "Lock Horizontal line" }).click();
    await expect.poll(async () => (await items(page)).find((item) => item.kind === "hline")?.locked).toBe(true);
    await list.getByRole("button", { name: "Delete Horizontal line" }).click();
    await expect.poll(() => count(page)).toBe(1);
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(drawing(page), "the list took the key").toHaveAttribute("aria-pressed", "true");
  });

  test("the style bar stays in the plot, goes with Show drawings off, and takes Escape for itself", async ({ page }) => {
    const bar = page.getByRole("toolbar", { name: "Drawing style" });
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.3, 0.88], [0.5, 0.99]); // at the bottom edge of the chart
    await expect(bar).toBeVisible();
    const canvas = await area(plot(page));
    const at = await area(bar);
    expect(at.y, "inside the plot: not above it").toBeGreaterThanOrEqual(canvas.y);
    expect(at.y + at.height, "and not on the time axis").toBeLessThanOrEqual(canvas.y + canvas.height * 0.9);
    expect(at.x).toBeGreaterThanOrEqual(canvas.x);
    expect(at.x + at.width).toBeLessThanOrEqual(canvas.x + canvas.width);

    // Escape closes a palette and hands focus back; with focus on a button of the bar it lets go of it. Draw stays on both times.
    await button(page, "Line colour").click();
    await expect(page.getByRole("group", { name: "Line colour" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: "Line colour" })).toHaveCount(0);
    await expect(button(page, "Line colour")).toBeFocused();
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(button(page, "Line colour")).not.toBeFocused();
    await expect(drawing(page), "the bar took the key").toHaveAttribute("aria-pressed", "true");
    await expect(bar).toBeVisible();

    // Show drawings off: the drawings go and so does the bar; showing them again does not bring a selection back.
    await showDrawings(page).click();
    await expect(bar).toHaveCount(0);
    await showDrawings(page).click();
    await expect(bar).toHaveCount(0);
    expect(await count(page)).toBe(1);
  });

  test("Undo takes back this tab's own drawing only: a drawing the other tab added stays", async ({ page, context }) => {
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.2, 0.3], [0.4, 0.5]);
    await expect.poll(() => count(page)).toBe(1);

    const other = await context.newPage();
    await openDesk(other, `/practice/replay?id=${lane.sessionId}`);
    await expect(other.getByRole("heading", { name: "TSLA", level: 1 })).toBeVisible();
    await drawing(other).click();
    await tool(other, "Horizontal line");
    await click(other, [0.5, 0.8]);
    await expect.poll(() => count(page)).toBe(2);

    await button(page, "Undo").click();
    await expect.poll(async () => (await items(page)).map((item) => item.kind)).toEqual(["hline"]);
    await button(page, "Redo").click();
    await expect.poll(async () => (await items(page)).map((item) => item.kind).sort()).toEqual(["hline", "rect"]);
    await other.close();
  });

  test("Draw off keeps the drawings on screen and the chart pans and zooms; in Select mode a drag on empty chart pans too", async ({ page }) => {
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.3, 0.3], [0.5, 0.5]);
    await expect.poll(() => count(page)).toBe(1);
    // Select mode, press on empty chart: no capture, the chart pans.
    await click(page, [0.9, 0.9]);
    const before = await fingerprint(page);
    await drag(page, [0.7, 0.8], [0.55, 0.8]);
    await settle(page);
    expect(await fingerprint(page), "Select mode, empty chart: the drag panned").not.toBe(before);
    expect(await count(page)).toBe(1);

    await drawing(page).click();
    await expect(page.getByRole("group", { name: "Drawing tools" })).toHaveCount(0);
    await expect.poll(() => ink(page)).toBeGreaterThan(100);
    const off = await fingerprint(page);
    await drag(page, [0.6, 0.8], [0.4, 0.8]);
    await settle(page);
    expect(await fingerprint(page), "Draw off: the drag panned").not.toBe(off);
    const box = await area(plot(page));
    const zoomed = await fingerprint(page);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.wheel(0, -400);
    await settle(page);
    expect(await fingerprint(page), "the wheel zooms").not.toBe(zoomed);
    await expect.poll(() => ink(page)).toBeGreaterThan(100);
  });

  test("the tool column sits clear of the legend, the Latest button and the price axis", async ({ page }) => {
    await drawing(page).click();
    await drag(page, [0.7, 0.8], [0.4, 0.8]); // Select mode: a drag on empty chart pans, which brings up Latest
    await settle(page);
    const column = page.getByRole("group", { name: "Drawing tools" });
    await expect(column).toBeVisible();
    const columnBox = await area(column);
    const chart = await area(page.locator(CHART));
    const canvasBox = await area(plot(page));
    const legend = await area(page.getByRole("button", { name: /EMA 9/ }).first());
    expect(columnBox.y, "below the legend").toBeGreaterThanOrEqual(legend.y + legend.height);
    expect(columnBox.x + columnBox.width, "left of the price axis (the last 80 px)").toBeLessThan(canvasBox.x + canvasBox.width - 80);
    expect(columnBox.x).toBeGreaterThanOrEqual(chart.x);
    const latest = page.getByRole("button", { name: "Latest", exact: true });
    if (await latest.isVisible()) {
      const at = await area(latest);
      const apart = at.x >= columnBox.x + columnBox.width || at.x + at.width <= columnBox.x || at.y >= columnBox.y + columnBox.height || at.y + at.height <= columnBox.y;
      expect(apart, "the column does not cover Latest").toBe(true);
    }
    // A flyout opens to the right of the column, inside the plot.
    await button(page, "Lines").click();
    const menu = await area(page.getByRole("menu", { name: "Lines tools" }));
    expect(menu.x).toBeGreaterThanOrEqual(columnBox.x + columnBox.width);
    expect(menu.x + menu.width).toBeLessThan(canvasBox.x + canvasBox.width - 80);
    await page.screenshot({ path: test.info().outputPath("drawing-toolbar-flyout.png") });
  });

  test("a drawing prints no date or time: nothing in the chart's text changes and the store holds numbers only", async ({ page }) => {
    const readout = () => page.locator(CHART).innerText();
    const text = await readout();
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.2, 0.3], [0.5, 0.6]);
    await expect.poll(() => count(page)).toBe(1);
    await settle(page);
    expect(await readout(), "a drawing adds no text to the chart").toBe(text);
    const json = JSON.stringify(await stored(page));
    expect(json).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}|AM|PM/);
  });

  // Escape keeps its documented work on this screen: it leaves full screen and closes the stop and note forms. Draw does not take the key from them.
  test("Escape with Draw on leaves full screen, and leaves Draw with it", async ({ page }) => {
    await drawing(page).click();
    await fullScreen(page).click();
    await expect(fullScreen(page)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(fullScreen(page)).toHaveAttribute("aria-pressed", "false");
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("Escape in the stop form closes the form and leaves Draw on", async ({ page, context }) => {
    await openTicket(page, context);
    const practice = await replayRail(page, "Practice");
    await practice.getByLabel("Quantity").fill("5");
    await practice.getByRole("button", { name: "Buy", exact: true }).click();
    await expect(practice.getByText(/^Long · 5 shares/)).toBeVisible();
    await drawing(page).click();
    await expect(drawing(page)).toHaveAttribute("aria-pressed", "true");
    await practice.getByRole("button", { name: "Set stop" }).click();
    const form = practice.getByRole("form", { name: "Stop loss" });
    await expect(form.getByRole("textbox", { name: "Stop loss" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
    await expect(drawing(page), "the form took the key").toHaveAttribute("aria-pressed", "true");
  });

  test("the same lane in two tabs keeps both tabs' drawings, and each tab sees the other's", async ({ page, context }) => {
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.2, 0.3], [0.4, 0.5]);
    await expect.poll(() => count(page)).toBe(1);

    const other = await context.newPage();
    await openDesk(other, `/practice/replay?id=${lane.sessionId}`);
    await expect(other.getByRole("heading", { name: "TSLA", level: 1 })).toBeVisible();
    await expect(showDrawings(other)).toBeEnabled(); // the second tab read the first one's drawing
    await drawing(other).click();
    await tool(other, "Horizontal line");
    await click(other, [0.5, 0.8]);
    await expect.poll(() => count(other)).toBe(2);

    // The first tab draws again without having been reloaded: its list is brought up to date, not written over the second tab's.
    await tool(page, "Trend line");
    await drag(page, [0.5, 0.3], [0.8, 0.4]);
    await expect.poll(() => count(page)).toBe(3);
    expect((await stored(page)).items.map((item: { kind: string }) => item.kind).sort()).toEqual(["hline", "rect", "trend"]);
    await other.close();
  });

  test("a chart-type switch and new bars with the clock running keep the drawings on the chart, where they were anchored", async ({ page, context }) => {
    await drawing(page).click();
    await tool(page, "Trend line");
    await drag(page, [0.2, 0.3], [0.5, 0.5]);
    await tool(page, "Horizontal line");
    await click(page, [0.4, 0.75]);
    await expect.poll(() => count(page)).toBe(2);
    await drawing(page).click();
    const anchors = (await stored(page)).items;
    expect(await ink(page)).toBeGreaterThan(100);

    // The price series is replaced by a line series: the drawings follow it.
    await page.getByRole("button", { name: "Chart", exact: true }).click();
    await page.getByRole("dialog", { name: "Chart settings" }).getByRole("radio", { name: "Line" }).check();
    await page.getByRole("button", { name: "Chart", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Chart settings" })).toHaveCount(0);
    await expect.poll(() => ink(page)).toBeGreaterThan(100);
    expect((await stored(page)).items, "a series swap does not touch the drawings").toEqual(anchors);

    // New bars arrive while the thread's clock runs (the chart follows the newest bar and the drawn bars move left).
    const readout = page.getByTestId("thread-clock-time");
    const before = (await readout.textContent()) ?? "";
    await playByApi(context, lane.threadId, 10);
    await expect(readout).not.toHaveText(before, { timeout: 15_000 });
    await page.waitForTimeout(9000); // at 10x a one-minute bar closes about every six seconds
    await clockByApi(context, lane.threadId, { running: false });
    await expect.poll(() => ink(page)).toBeGreaterThan(100);
    expect((await stored(page)).items, "a new bar does not move an anchor").toEqual(anchors);

    // And back to candles: still there.
    await page.getByRole("button", { name: "Chart", exact: true }).click();
    await page.getByRole("dialog", { name: "Chart settings" }).getByRole("radio", { name: "Candles" }).check();
    await page.getByRole("button", { name: "Chart", exact: true }).click();
    await expect.poll(() => ink(page)).toBeGreaterThan(100);
  });

  // A drawing is anchored in (time, price), so it keeps its place when the interval changes. A 5m bar at 09:40 is no 15m bar time: its corner sits between
  // two 15m bars, and it must still be painted there, not collapsed onto the left edge.
  test("a rectangle drawn on 5m between times that are no 15m bar time is still painted on 15m", async ({ page, context }) => {
    await jumpByApi(context, lane.threadId, `${DAY}T10:00:00${ET_OFFSET}`);
    await expect(page.getByTestId("thread-clock-time")).toContainText("10:00:00 AM");
    await interval(page, "5m").click();
    await expect(page.locator("section[aria-label='TSLA 5m market chart']")).toBeVisible();
    await drawing(page).click();
    await tool(page, "Rectangle");
    await drag(page, [0.3, 0.35], [0.7, 0.65]);
    await expect.poll(() => count(page)).toBe(1);
    await drawing(page).click(); // Draw off before the chart is switched
    const anchors = (await stored(page)).items;
    // A 15m bar starts on a quarter hour (09:30 ET, then every 15 minutes): both corners must be off those, or this step proves nothing.
    expect(anchors[0].points[0].t % 900, "the first corner is no 15m bar time").not.toBe(0);
    expect(anchors[0].points[1].t % 900, "the second corner is no 15m bar time").not.toBe(0);

    await interval(page, "15m").click();
    await expect(page.locator("section[aria-label='TSLA 15m market chart']")).toBeVisible();
    // Inside the plot, a tenth to nine tenths of its width: a corner collapsed onto the left edge paints a line there and nothing in the middle.
    await expect.poll(() => ink(page, 0.1, 0.9), "the rectangle is painted inside the plot").toBeGreaterThan(100);
    expect((await stored(page)).items, "the switch leaves the anchors as they were").toEqual(anchors);
  });
});
