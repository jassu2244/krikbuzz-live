import { test, expect } from "@playwright/test";
for (const width of [1366, 390, 320]) {
  test("Match centre at " + width, async ({ page, context }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.locator("#status")).toHaveText("LIVE");
    const events = page.locator("#events .event");
    await expect(events).toHaveCount(6);
    await page.locator("#older").click();
    const sequences = () =>
      events.evaluateAll((rows) => rows.map((r) => Number(r.dataset.seq)));
    const earlier = await sequences();
    await page.locator("#older").click();
    expect((await sequences())[0]).toBe(earlier[5] - 1);
    await page.locator("#newer").click();
    expect(await sequences()).toEqual(earlier);
    const next = await live.tick("4");
    await expect
      .poll(async () =>
        Number((await page.locator("#range").innerText()).split(" of ")[1]),
      )
      .toBeGreaterThanOrEqual(next.seq);
    expect(await sequences()).toEqual(earlier);
    await page.locator("#returnLive").click();
    await expect(page.locator("#newer")).toBeDisabled();
    await page.locator("#filter").selectOption("out");
    await expect(page.locator("#events .wicket")).toHaveCount(3);
    await page.locator("#filter").selectOption("all");
    await expect(events).toHaveCount(6);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: "test-results/view-" + width + ".png" });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.locator("#askOpen").click();
    await page.getByText("Who is the top scorer?").click();
    await expect(page.locator("#answer")).toContainText("Match leader");
    await expect(page.getByLabel("Your question")).toHaveValue("");
    await page.getByLabel("Your question").fill("Write hello world code");
    await page.getByLabel("Your question").press("Enter");
    await expect(page.locator("#answer .reply")).toHaveCount(2);
    await expect(page.locator("#answer")).toContainText("can’t answer");
    await expect(page.locator("#answer .mine")).toHaveCount(2);
    await expect(page.getByLabel("Your question")).toHaveValue("");
    await page.screenshot({ path: "test-results/ask-" + width + ".png" });
    await page.keyboard.press("Escape");
    await page.locator("#askOpen").click();
    await expect(page.locator("#answer .mine")).toHaveCount(2);
    await page.locator("#clearThread").click();
    await expect(page.locator("#answer .mine")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.locator("#account").click();
    await page.locator("#switch").click();
    await page.getByLabel("Display name").fill("Fan " + width);
    await page.getByLabel("Email").fill("fan" + width + "@example.org");
    await page.getByLabel("Password").fill("ExamplePass123");
    await page.locator("#credentials button").click();
    await expect(page.locator("#account")).toContainText("Fan " + width);
    await page.locator('[data-bucket="6-10"]').click();
    await expect(page.locator("#pickState")).toContainText("Locked in");
    if (width < 841) await page.locator('[data-tab="chat"]').click();
    await page
      .getByLabel("Chat message", { exact: true })
      .fill("What a game " + width);
    await page.getByLabel("Send message").click();
    await expect(page.locator("#messages")).toContainText(
      "What a game " + width,
    );
    await page.locator('[data-tab="card"]').click();
    await expect(page.locator("#card")).toContainText("India");
    await page.locator("#bars button").first().click();
    await expect(page.locator("#overInfo")).toHaveText(
      "Over 1 · 12 runs · 1 wkts",
    );
    await expect(page.locator("#replay .ball")).toHaveCount(6);
    await page.locator("#latest").click();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({ path: "test-results/card-" + width + ".png" });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await context.setOffline(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator('[data-tab="card"]').click();
    await expect(page.locator("#card")).toContainText("India");
    await context.setOffline(false);
    await expect(page.locator("#status")).toHaveText("LIVE", {
      timeout: 12000,
    });
    expect(errors).toEqual([]);
  });
}
import { start } from "../server/index.js";
let live;
test.beforeAll(async () => {
  live = await start({
    port: 3111,
    env: { DB_PATH: ":memory:" },
    seed: 0,
    interval: 2600,
  });
  for (let i = 0; i < 33; i++)
    await live.tick(
      ["1", "0", "4", "W", "1", "6", "2", "0", "1", "0", "1", "0"][i % 12],
    );
});
test.afterAll(async () => {
  await live?.stop();
});
