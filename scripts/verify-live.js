// Read-only release check for a public instance. Use LIVE_URL or run locally.
import assert from "node:assert/strict";
import WebSocket from "ws";
import { chromium } from "@playwright/test";
const origin = new URL(process.env.LIVE_URL || "http://127.0.0.1:3000").origin;
async function read(path, body) {
  const res = await fetch(origin + path, {
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(65000),
  });
  assert.equal(res.status, 200, path + " returned " + res.status);
  return res.json();
}
assert.deepEqual(await read("/api/health"), { status: "ok" });
const path = "/api/matches/demo";
const s = (await read("/api/matches")).matches[0];
console.log("Match", s.id, s.seq, s.runs, s.overs);
const since = Math.max(0, s.seq - 5);
const { balls } = await read(path + "/balls?since=" + since);
assert.ok(balls.length >= 5);
assert.ok(balls.every((b, i) => b.seq === since + i + 1 && b.commentary));
const stream = new WebSocket(
  origin.replace(/^http/, "ws") + "/ws?matchId=demo&since=" + since,
);
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error("Replay timeout")), 18000);
  let seq = since;
  stream.on("error", reject);
  stream.on("message", (raw) => {
    try {
      const event = JSON.parse(raw);
      if (event.type === "ball") assert.equal(event.seq, ++seq);
      if (event.type === "sync") {
        assert.equal(seq, event.match.seq);
        assert.ok(seq >= s.seq);
        clearTimeout(timer);
        stream.terminate();
        resolve();
      }
    } catch (e) {
      reject(e);
    }
  });
}).finally(() => stream.terminate());
const known = await read(path + "/ask", { question: "Who is the top scorer?" });
const unknown = await read(path + "/ask", {
  question: "Will it rain next Sunday?",
});
console.log(known, unknown);
assert.match(known.answer, /runs/);
assert.match(unknown.answer, /can’t answer/);
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin);
  await page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "LIVE",
    null,
    { timeout: 25000 },
  );
  const first = await page.locator("#events .event").first().innerText();
  await page.waitForFunction(
    (text) => document.querySelector("#events .event")?.innerText !== text,
    first,
    { timeout: 15000 },
  );
  const events = page.locator("#events .event");
  if (await page.locator("#older").isEnabled()) {
    assert.equal(await events.count(), 6);
    await page.locator("#older").click();
    const sequences = () =>
      events.evaluateAll((items) => items.map((item) => item.dataset.seq));
    const before = await sequences();
    const range = await page.locator("#range").innerText();
    await page.waitForFunction(
      (label) => document.querySelector("#range").innerText !== label,
      range,
      { timeout: 10000 },
    );
    assert.deepEqual(await sequences(), before);
    await page.locator("#returnLive").click();
    assert.equal(await page.locator("#newer").isDisabled(), true);
    console.log("Commentary history stays pinned and returns to live.");
  }
  await page.locator("#askOpen").click();
  await page.locator("#questions button").first().click();
  await page.locator("#answer .reply:not(.pending)").first().waitFor();
  assert.match(await page.locator("#answer").innerText(), /Match leader/);
  await page.getByLabel("Your question").fill("Write hello world code");
  await page.getByLabel("Your question").press("Enter");
  await page.locator("#answer .reply:not(.pending)").nth(1).waitFor();
  assert.equal(await page.locator("#answer .mine").count(), 2);
  assert.equal(await page.getByLabel("Your question").inputValue(), "");
  assert.match(await page.locator("#answer").innerText(), /can’t answer/);
  await page.keyboard.press("Escape");
  await page.locator('[data-tab="card"]').click();
  await page.locator("#tables table").first().waitFor({ state: "visible" });
  await page.screenshot({ path: "test-results/release.png" });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('[data-tab="card"]').click();
  await page.locator("#tables table").first().waitFor({ state: "visible" });
  await context.setOffline(false);
  await page.waitForFunction(
    () => document.querySelector("#status")?.textContent === "LIVE",
    null,
    { timeout: 20000 },
  );
  assert.deepEqual(errors, []);
  console.log(
    "Replay, Ask, clean Chrome profile, mobile scorecard, offline reload and reconnect passed.",
  );
} finally {
  await browser.close();
}
