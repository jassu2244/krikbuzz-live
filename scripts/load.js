import WebSocket from "ws";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
export async function measure(origin, count = 50, deliveries = 5) {
  const { matches } = await (await fetch(origin + "/api/matches")).json();
  const since = matches[0].seq;
  const url = new URL("/ws?matchId=demo&since=" + since, origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const clients = [],
    samples = new Map();
  let synced = 0,
    first = 0,
    retries = 0,
    done = false;
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("Timed out waiting for deliveries")),
        45000,
      );
      timeout.unref();
      function connect(attempt = 0) {
        if (done) return;
        const ws = new WebSocket(url, { handshakeTimeout: 5500 });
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
              first = event.match.seq + 1;
            if (event.type !== "ball") return;
            assert.equal(event.seq, previous + 1);
            previous = event.seq;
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
    const rows = [...samples.values()].slice(0, deliveries);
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
    assert.ok(
      maxSpread < 1000 && maxLatency < 1000,
      "Delivery budget exceeded. Check server/client clock alignment.",
    );
  } finally {
    done = true;
    for (const ws of clients) ws.terminate();
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  await measure(process.env.LIVE_URL || "http://127.0.0.1:3000");
