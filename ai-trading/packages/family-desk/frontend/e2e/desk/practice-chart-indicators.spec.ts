import type { Page } from "@playwright/test";
import { stepBar } from "./clock-helpers";
import { expect, prepareDesk, test } from "./helpers";
import { startLane } from "./lane-helpers";

// The replay chart's indicators (design-replay-chart §b): each one is a checkbox in "Chart ▾", a legend button while it is on, and a saved choice.
// Overlays draw on the price chart; panes are rows of the chart under it. The stub day is TSLA at one-minute bars from 09:30 ET.

const STORE_KEY = "desk.replayChart";
const OVERLAYS = [
  { id: "sma50", setting: "SMA 50", legend: "SMA 50" },
  { id: "sma200", setting: "SMA 200", legend: "SMA 200" },
  { id: "boll", setting: "Bollinger Bands (20, 2)", legend: "BB 20, 2" },
] as const;
const PANES = [
  { id: "rsi", setting: "RSI (14)", legend: "RSI (14)" },
  { id: "macd", setting: "MACD (12, 26, 9)", legend: "MACD (12, 26, 9)" },
  { id: "stoch", setting: "Stochastic (14, 3, 3)", legend: "Stoch (14, 3, 3)" },
  { id: "atr", setting: "ATR (14)", legend: "ATR (14)" },
] as const;

const chartSettings = (page: Page) => page.getByRole("button", { name: "Chart", exact: true });
const popover = (page: Page) => page.getByRole("dialog", { name: "Chart settings" });
const legendButton = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")}`) });
const stored = async (page: Page) => JSON.parse((await page.evaluate((key) => localStorage.getItem(key), STORE_KEY))!) as { v: number; on: Record<string, boolean> };

/** The library lays the chart out as a table: one row per pane, one separator row between two panes, and the time axis row. */
const chartTable = (page: Page) => page.locator("section[aria-label='TSLA 1m market chart'] table[cellspacing]");
const panesDrawn = (page: Page) => chartTable(page).evaluate((table) => table.querySelectorAll(":scope > tr, :scope > tbody > tr").length / 2);

async function setting(page: Page, name: string, on: boolean) {
  await chartSettings(page).click();
  await expect(popover(page)).toBeVisible();
  const box = popover(page).getByRole("checkbox", { name, exact: true });
  await (on ? box.check() : box.uncheck());
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
}

test.describe("Practice replay chart: indicators", () => {
  test.beforeEach(async ({ context, page }) => {
    await prepareDesk(context);
    await startLane(page, context);
    await stepBar(page, 3);
  });

  test("the chart opens as it always did: price, VWAP and the two EMAs, no pane, none of the new lines", async ({ page }) => {
    expect(await panesDrawn(page)).toBe(1);
    for (const name of ["VWAP", "EMA 9", "EMA 21"]) await expect(legendButton(page, name)).toHaveAttribute("aria-pressed", "true");
    for (const { legend } of [...OVERLAYS, ...PANES]) await expect(legendButton(page, legend)).toHaveCount(0);
    await chartSettings(page).click();
    for (const { setting: name } of [...OVERLAYS, ...PANES]) await expect(popover(page).getByRole("checkbox", { name, exact: true })).not.toBeChecked();
    await expect(popover(page).getByRole("group", { name: "Overlays" })).toBeVisible();
    await expect(popover(page).getByRole("group", { name: "Panes" })).toBeVisible();
  });

  for (const overlay of OVERLAYS) {
    test(`${overlay.setting}: on from the settings, off from the legend, saved across a reload`, async ({ page }) => {
      await setting(page, overlay.setting, true);
      const entry = legendButton(page, overlay.legend);
      await expect(entry).toHaveAttribute("aria-pressed", "true");
      expect(await panesDrawn(page), "an overlay adds no pane").toBe(1);
      expect((await stored(page)).on[overlay.id]).toBe(true);

      await page.reload();
      await expect(page.getByRole("heading", { name: "TSLA", level: 1 })).toBeVisible();
      await expect(legendButton(page, overlay.legend)).toHaveAttribute("aria-pressed", "true");

      await legendButton(page, overlay.legend).click();
      await expect(legendButton(page, overlay.legend)).toHaveCount(0);
      await expect(legendButton(page, "EMA 21"), "the entry went away: focus moves to the one now in its place, not to the page").toBeFocused();
      expect((await stored(page)).on[overlay.id]).toBe(false);
      await chartSettings(page).click();
      await expect(popover(page).getByRole("checkbox", { name: overlay.setting, exact: true })).not.toBeChecked();
    });
  }

  for (const pane of PANES) {
    test(`${pane.setting}: a pane appears and disappears with its toggle and is saved across a reload`, async ({ page }) => {
      await setting(page, pane.setting, true);
      await expect.poll(() => panesDrawn(page)).toBe(2);
      await expect(legendButton(page, pane.legend)).toHaveAttribute("aria-pressed", "true");
      expect((await stored(page)).v).toBe(2);
      expect((await stored(page)).on[pane.id]).toBe(true);

      await page.reload();
      await expect(page.getByRole("heading", { name: "TSLA", level: 1 })).toBeVisible();
      await expect.poll(() => panesDrawn(page)).toBe(2);
      await expect(legendButton(page, pane.legend)).toHaveAttribute("aria-pressed", "true");

      await legendButton(page, pane.legend).click();
      await expect.poll(() => panesDrawn(page)).toBe(1);
      await expect(legendButton(page, pane.legend)).toHaveCount(0);
      await expect(legendButton(page, "EMA 21"), "the entry went away: focus moves to the one now in its place, not to the page").toBeFocused();
      await setting(page, pane.setting, true);
      await expect.poll(() => panesDrawn(page)).toBe(2);
      await setting(page, pane.setting, false);
      await expect.poll(() => panesDrawn(page)).toBe(1);
      expect((await stored(page)).on[pane.id]).toBe(false);
    });
  }

  test("at most three panes at once: the fourth checkbox is disabled and says why, and frees up when one goes", async ({ page }) => {
    for (const pane of PANES.slice(0, 3)) await setting(page, pane.setting, true);
    await expect.poll(() => panesDrawn(page)).toBe(4);
    await chartSettings(page).click();
    const atr = popover(page).getByRole("checkbox", { name: "ATR (14)", exact: true });
    await expect(atr).toBeDisabled();
    await expect(popover(page).getByText("Up to 3 panes at once.")).toBeVisible();
    await expect(popover(page).getByRole("checkbox", { name: "RSI (14)", exact: true })).toBeEnabled();
    await popover(page).getByRole("checkbox", { name: "RSI (14)", exact: true }).uncheck();
    await expect(atr).toBeEnabled();
    await atr.check();
    await page.keyboard.press("Escape");
    await expect.poll(() => panesDrawn(page)).toBe(4);
    // The price pane keeps the larger share of the chart with three panes under it.
    const rows = await chartTable(page).locator(":scope > tr, :scope > tbody > tr").evaluateAll((trs) => trs.map((tr) => tr.getBoundingClientRect().height));
    expect(rows[0], "the price pane is taller than every indicator pane").toBeGreaterThan(Math.max(rows[2]!, rows[4]!, rows[6]!));
  });

  // M2 (live walk, 2026-12-15): "Latest" sat at the bottom-right of the whole canvas, on top of the lowest indicator pane's axis tags. It rests on the price pane's
  // bottom edge instead. The chart keeps each indicator pane's top on its wrapper (`data-pane-tops`, px from the wrapper's top), since a canvas has no element per pane.
  test("with MACD and RSI on and the view parked, Latest sits above the first indicator pane, clear of every pane's tags; with no pane it sits above the time axis", async ({ page }) => {
    const wrap = page.locator("section[aria-label$='market chart'] [data-pane-tops]");
    const latest = page.getByRole("button", { name: "Latest", exact: true });
    const plot = (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;
    const parkAway = async () => {
      const y = plot.y + plot.height / 3;
      await page.mouse.move(plot.x + plot.width * 0.7, y);
      await page.mouse.down();
      await page.mouse.move(plot.x + plot.width * 0.7 - 100, y, { steps: 12 });
      await page.mouse.up();
      await expect(latest, "parked: Latest shows").toBeVisible();
    };
    await parkAway();
    const wrapBox = (await wrap.boundingBox())!;
    const bare = (await latest.boundingBox())!;
    expect(bare.y + bare.height, "no indicator pane: Latest clears the time axis, as before").toBeLessThanOrEqual(wrapBox.y + wrapBox.height - 8);
    expect(await wrap.getAttribute("data-pane-tops"), "no indicator pane: no pane tops").toBe("");

    await setting(page, "MACD (12, 26, 9)", true);
    await setting(page, "RSI (14)", true);
    await expect.poll(() => panesDrawn(page)).toBe(3);
    await expect(latest, "the view is still parked").toBeVisible();
    await expect.poll(async () => (await wrap.getAttribute("data-pane-tops"))!.split(",").length, { message: "the chart has reported both panes' tops" }).toBe(2);
    const tops = (await wrap.getAttribute("data-pane-tops"))!.split(",").map(Number);
    const firstPaneTop = (await wrap.boundingBox())!.y + tops[0]!;
    // The button's box must not reach into any indicator pane: every pane starts at or below the first one's top.
    await expect.poll(async () => { const box = (await latest.boundingBox())!; return box.y + box.height; }, { message: "Latest rests on the price pane's bottom edge, above both indicator panes" }).toBeLessThanOrEqual(firstPaneTop);
    const box = (await latest.boundingBox())!;
    expect(box.y, "and stays inside the price pane, below the chart's top").toBeGreaterThan((await wrap.boundingBox())!.y + 40);
  });

  test("a store from before the indicators (version 1) is dropped and the default chart shows", async ({ page }) => {
    await page.evaluate((key) => localStorage.setItem(key, '{"v":1,"type":"line","on":{"vwap":false,"ema9":true,"ema21":true,"volume":true,"prior_close":true,"session":true,"opening_range":true}}'), STORE_KEY);
    await page.reload();
    await expect(page.getByRole("heading", { name: "TSLA", level: 1 })).toBeVisible();
    await expect(legendButton(page, "VWAP")).toHaveAttribute("aria-pressed", "true");
    expect(await panesDrawn(page)).toBe(1);
  });
});
