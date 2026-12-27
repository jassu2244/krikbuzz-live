import WebSocket from "ws";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { appendFileSync } from "node:fs";
async function readCursor(origin) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(new URL("/api/matches", origin), {
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok)
        throw Error("Match request returned " + response.status);
      return (await response.json()).matches[0].seq;
    } catch (error) {
      if (attempt === 3) throw error;
      console.warn(
        "Initial match request failed. Retrying before opening sockets.",
      );
    }
  }
}
export async function measure(origin, count = 50, deliveries = 5) {
  const since = await readCursor(origin);
  const url = new URL("/ws?matchId=demo&since=" + since, origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const clients = [],
    samples = new Map();
  let synced = 0,
    latest = since,
    first = 0,
    retries = 0,
    done = false;
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("Timed out waiting for deliveries")),
        40000 + deliveries * 3000,
      );
      timeout.unref();
      function connect(attempt = 0) {
        if (done) return;
        const ws = new WebSocket(url, { handshakeTimeout: 8500 });
        clients.push(ws);
        let previous = since;
        let connected = false;
        ws.on("open", () => (connected = true));
        ws.on("error", (error) => {
          if (done) return;
          if (connected || attempt >= 3) return reject(error);
          retries++;
          setTimeout(() => connect(attempt + 1), 250);
        });
        ws.on("message", (message) => {
          try {
            const event = JSON.parse(message);
            if (event.type === "sync" && ++synced === count)
              first = Math.max(latest, event.match.seq) + 1;
            if (event.type !== "ball") return;
            assert.equal(event.seq, previous + 1);
            previous = event.seq;
            latest = Math.max(latest, event.seq);
            if (!first || event.seq < first) return;
            const times = samples.get(event.seq) || [];
            times.push({ receipt: Date.now(), lag: Date.now() - event.at });
            samples.set(event.seq, times);
            if (
              event.seq === first + deliveries - 1 &&
              times.length === count
            ) {
              clearTimeout(timeout);
              resolve();
            }
          } catch (error) {
            reject(error);
          }
        });
      }
      for (let i = 0; i < count; i++) connect();
    });
    const rows = Array.from(
      { length: deliveries },
      (_, i) => samples.get(first + i) || [],
    );
    for (const row of rows) assert.equal(row.length, count);
    const maxSpread = Math.max(
      ...rows.map((row) => row.at(-1).receipt - row[0].receipt),
    );
    const maxLatency = Math.max(...rows.flat().map((r) => r.lag));
    console.log({
      clients: count,
      handshakeRetries: retries,
      deliveries,
      messages: rows.flat().length,
      maxSpread,
      maxLatency,
    });
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        "### WebSocket delivery\n\n" +
          count +
          " fans × " +
          deliveries +
          " deliveries. " +
          rows.flat().length +
          " messages. " +
          retries +
          " handshake retries. Maximum spread " +
          maxSpread +
          " ms. Maximum latency " +
          maxLatency +
          " ms.\n",
      );
    assert.ok(
      maxSpread < 1000 && maxLatency < 1000,
      "Delivery budget exceeded. Check server/client clock alignment.",
    );
  } finally {
    done = true;
    for (const ws of clients) ws.terminate();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await measure(process.env.LIVE_URL || "http://127.0.0.1:3000");
