import { expect, openDesk, prepareDesk, test } from "./helpers";
import { createThreadByApi, openLaneByApi, playByApi } from "./hub-helpers";

// M1 (live walk, 2026-12-15): an uncaught `Error: Value is null` from the chart, intermittently. The library hit-tests every shown series whenever the crosshair
// moves, and a series' `applyOptions` (or a mouse move) moves it. A histogram run (the volume's, the session shading's) that the view has just moved wholly past
// still holds its old drawing but has no first value in the new view, and the histogram's hit test asserts on that. The chart took the run's visibility away
// (`ChunkedSeries.cull`) with the crosshair live and the runs left of the view still shown. The stub's 5m lane on XOM has a few thousand lookback bars, several runs.

test("a pointer resting on the plot while the view is flung toward older and newer bars raises no page error", async ({ page, context }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await prepareDesk(context);
  const threadId = await createThreadByApi(context, { interval: "5m" });
  const sessionId = await openLaneByApi(context, threadId, "XOM");
  await openDesk(page, `/practice/replay?id=${sessionId}`);
  await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
  await playByApi(context, threadId, 10); // bars keep arriving: each one is a `update` on the series the pointer's crosshair is hit-testing
  const plot = (await page.locator("section[aria-label$='market chart'] canvas").first().boundingBox())!;
  const x = plot.x + plot.width / 2;
  const y = plot.y + plot.height * 0.4;
  for (let cycle = 0; cycle < 12; cycle += 1) {
    await page.mouse.move(x, y);
    await page.mouse.wheel(-6000 - (cycle % 4) * 3000, 0); // toward older bars, across several runs
    await page.mouse.move(x + 3, y + 2);
    await page.waitForTimeout(150);
    await page.mouse.wheel(9000 + (cycle % 3) * 6000, 0); // and back past them, toward the newest
    await page.mouse.move(x + 6, y + 4);
    await page.waitForTimeout(150 + (cycle % 4) * 250);
  }
  await expect(page.locator("section[aria-label$='market chart'] canvas").first(), "the chart is still on screen").toBeVisible();
  expect(errors, "no uncaught error from the chart").toEqual([]);
});
