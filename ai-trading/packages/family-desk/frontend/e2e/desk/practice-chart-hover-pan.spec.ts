import type { Page } from "@playwright/test";
import { expect, openDesk, prepareDesk, test } from "./helpers";
import { createThreadByApi, openLaneByApi } from "./hub-helpers";

// M1 (live walk, 2026-12-15): an uncaught `Error: Value is null` from the chart, intermittently. The library hit-tests every shown series whenever the crosshair
// moves, and a series' `applyOptions` (or a mouse move) moves it. A histogram run (the volume's, the session shading's) that the view has just moved wholly past
// still holds its old drawing but has no first value in the new view, and the histogram's hit test asserts on that. The chart took the run's visibility away
// (`ChunkedSeries.cull`) with the crosshair live and the runs left of the view still shown. The stub's 5m lane on XOM has a few thousand lookback bars, several runs.
//
// The window is one task long (the library redraws on the next frame, and the cull runs inside the range change), so the fling is one dispatched wheel event, not a
// round trip from the test: no frame can land between the move of the view and the cull, and the test fails every time on a chart without the fix.

const PLOT = "section[aria-label$='market chart'] canvas";

async function openLane(page: Page, context: Parameters<typeof prepareDesk>[0]) {
  await prepareDesk(context);
  const threadId = await createThreadByApi(context, { interval: "5m" });
  const sessionId = await openLaneByApi(context, threadId, "XOM");
  await openDesk(page, `/practice/replay?id=${sessionId}`);
  await expect(page.getByTestId("thread-clock-time")).toContainText("9:30:00");
  return (await page.locator(PLOT).first().boundingBox())!;
}

/** A wheel event on the plot in one task (a trackpad's horizontal fling), after two frames have drawn the view as it is. */
const fling = (page: Page, deltaX: number) => page.evaluate(async ({ selector, deltaX }) => {
  const canvas = document.querySelector(selector)!;
  const box = canvas.getBoundingClientRect();
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  canvas.dispatchEvent(new WheelEvent("wheel", { deltaX, deltaMode: 0, clientX: box.x + box.width / 2, clientY: box.y + box.height * 0.4, bubbles: true, cancelable: true }));
}, { selector: PLOT, deltaX });

test("a pointer resting on the plot while the view is flung toward older and then newer bars raises no page error", async ({ page, context }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const plot = await openLane(page, context);
  await page.mouse.move(plot.x + plot.width / 2, plot.y + plot.height * 0.4); // the crosshair is live from here on
  for (let cycle = 0; cycle < 4; cycle += 1) {
    await fling(page, -(6000 + cycle * 3000)); // toward older bars, across several runs
    await fling(page, 9000 + cycle * 3000); // and back past them, toward the newest
  }
  await expect(page.locator(PLOT).first(), "the chart is still on screen").toBeVisible();
  expect(errors, "no uncaught error from the chart").toEqual([]);
});

test("when a fling takes the crosshair away the hover readout goes with it, back to the newest bar's values", async ({ page, context }) => {
  test.setTimeout(120_000);
  const plot = await openLane(page, context);
  const title = page.getByText(/^XOM · 5m · O /);
  const idle = await title.innerText();
  // Over the plot at a bar other than the newest: the readout follows the crosshair.
  await page.mouse.move(plot.x + plot.width * 0.3, plot.y + plot.height * 0.4);
  await page.mouse.move(plot.x + plot.width * 0.3 + 4, plot.y + plot.height * 0.4 + 2);
  await expect.poll(() => title.innerText(), { message: "the readout shows the bar under the pointer" }).not.toBe(idle);
  // A fling across run boundaries hides runs, which takes the crosshair away without a word from the library: the pointer has not moved, the readout must not keep its bar.
  await fling(page, -9000);
  await expect.poll(() => title.innerText(), { message: "the readout is the newest bar's again" }).toBe(idle);
});
