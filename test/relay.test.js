import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import WebSocket from "ws";
import Redis from "ioredis";
import Mock from "ioredis-mock";
import { start } from "../server/index.js";
import { relay } from "../server/realtime/relay.js";
test(
  "Two hubs share one authoritative sequence over pub/sub",
  { timeout: 8000 },
  async (t) => {
    const redis = () =>
      process.env.TEST_REDIS_URL
        ? new Redis(process.env.TEST_REDIS_URL)
        : new Mock();
    const primary = await start({
      env: { DB_PATH: ":memory:" },
      publisher: redis(),
      port: 0,
      interval: 0,
      seed: 3,
    });
    t.after(() => primary.stop());
    const origin = "http://127.0.0.1:" + primary.server.address().port;
    const secondary = await relay(origin, redis(), 0);
    t.after(() => secondary.stop());
    const mirror = "http://127.0.0.1:" + secondary.server.address().port;
    assert.equal(
      (await (await fetch(mirror + "/api/health")).json()).status,
      "ok",
    );
    const clients = [origin, mirror].map(
      (o) =>
        new WebSocket(o.replace("http", "ws") + "/ws?matchId=demo&since=1"),
    );
    const deliveries = [[], []];
    const read = clients.map(
      (ws, i) =>
        new Promise((resolve) =>
          ws.on("message", (raw) => {
            const event = JSON.parse(raw);
            if (event.type === "ball") deliveries[i].push(event.seq);
            if (event.type === "sync") resolve();
          }),
        ),
    );
    await Promise.all(read);
    const live = once(clients[1], "message");
    await primary.tick("4");
    await live;
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(deliveries, [
      [2, 3, 4],
      [2, 3, 4],
    ]);
    for (const ws of clients) ws.terminate();
  },
);
