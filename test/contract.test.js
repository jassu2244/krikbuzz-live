import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import { start } from "../server/index.js";
import { measure } from "../scripts/load.js";
const root = "/api/matches/demo";
function client(live) {
  const origin = "http://127.0.0.1:" + live.server.address().port;
  async function request(path, body, token, status = 200) {
    const res = await fetch(
      origin + (path.startsWith("/") ? path : root + "/" + path),
      {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    const data = await res.json();
    assert.equal(
      res.status,
      status,
      path + " " + JSON.stringify(data).slice(0, 150),
    );
    return data;
  }
  return { origin, request };
}
test(
  "Live contract, duplicate race, abuse, locking, restart and replay",
  { timeout: 30000 },
  async (t) => {
    const env = {
      DB_PATH: join(mkdtempSync(join(tmpdir(), "kb-")), "live.sqlite"),
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      ADMIN_EMAIL: "admin@example.org",
      ADMIN_PASSWORD: randomUUID(),
    };
    const options = { port: 0, interval: 0, env, seed: 0 };
    let live = await start(options);
    t.after(() => live.stop());
    const { request, origin } = client(live);
    assert.equal(live.info().seq, 0, "Use a new, empty TEST_DATABASE_URL");
    assert.deepEqual(await request("/api/health"), { status: "ok" });
    assert.equal((await request("/api/matches")).matches[0].id, "demo");
    await request("/api/matches/missing/balls", null, null, 404);
    await request("balls?since=-1", null, null, 400);
    const creds = {
      email: "fan@example.com",
      password: "testFan123",
      name: "Test Fan",
      role: "admin",
    };
    const { user, token } = await request("/api/auth/signup", creds);
    assert.equal(user.role, "fan");
    await request("/api/auth/signup", creds, null, 409);
    await request(
      "/api/auth/login",
      { ...creds, password: "wrongpass" },
      null,
      401,
    );
    assert.equal((await request("/api/auth/login", creds)).user.id, user.id);
    await request("simulate", {}, token, 403);
    await request("simulate", {}, null, 401);
    const admin = await request("/api/auth/login", {
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    });
    assert.equal(admin.user.role, "admin");
    const ws = new WebSocket(
      origin.replace("http", "ws") + "/ws?matchId=demo&since=0",
    );
    const messages = [];
    ws.on("message", (buf) => messages.push(JSON.parse(buf)));
    await once(ws, "open");
    await live.tick("Wd");
    const pick = { innings: 1, over: 2, bucket: "6-10" };
    await request("predictions", pick, null, 401);
    await request("predictions", { ...pick, bucket: "bad" }, token, 400);
    await request("predictions", { ...pick, over: 1 }, token, 409);
    const race = await Promise.all(
      [1, 2].map(() =>
        fetch(origin + root + "/predictions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify(pick),
        }),
      ),
    );
    assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
    for (let i = 0; i < 6; i++) await live.tick("0");
    ws.close();
    await once(ws, "close");
    assert.deepEqual(
      messages.filter((v) => v.type === "ball").map((b) => b.seq),
      [1, 2, 3, 4, 5, 6, 7],
    );
    await live.tick("Wd");
    await request("predictions", pick, token, 409);
    for (let i = 0; i < 6; i++) await live.tick("1");
    assert.equal((await request("leaderboard")).leaderboard[0].points, 10);
    const replay = new WebSocket(
      origin.replace("http", "ws") + "/ws?matchId=demo&since=7",
    );
    const missed = [];
    replay.on("message", (buf) => missed.push(JSON.parse(buf)));
    await once(replay, "open");
    await live.tick("6");
    await request("chat", { text: "you idiot" }, token, 422);
    for (let i = 0; i < 4; i++)
      await request("chat", { text: "great hit " + i }, token);
    await request("chat", { text: "too fast" }, token, 429);
    assert.match(
      (await request("ask", { question: "Who is the top scorer?" })).answer,
      /runs/,
    );
    assert.match(
      (await request("ask", { question: "Will it rain tomorrow?" })).answer,
      /can’t/,
    );
    assert.equal((await request("simulate", {}, admin.token)).seq, 16);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(missed.filter((v) => v.type === "chat").length, 4);
    assert.deepEqual(
      missed.filter((v) => v.type === "ball").map((v) => v.seq),
      [8, 9, 10, 11, 12, 13, 14, 15, 16],
    );
    const original = live.info();
    await live.stop();
    live = await start(options);
    assert.deepEqual(live.info(), original);
    const next = client(live).request;
    assert.equal(
      (await next("predictions", null, token)).predictions[0].points,
      10,
    );
    assert.equal((await next("chat")).chat.length, 4);
    assert.equal((await next("balls?since=7")).balls.length, 9);
    for (let i = 0; i < 115; i++) await live.tick("W");
    const full = (await next("balls?since=0")).balls;
    assert.equal(full.length, 131);
    assert.equal(full.at(-1).round, live.info().round);
    assert.equal((await next("snapshot")).match.recap.highlights.length, 3);
    await next("/api/auth/logout", {}, token);
    await next("chat", { text: "hi" }, token, 401);
  },
);
test(
  "50 sockets and a stalled model do not delay the feed",
  { timeout: 12000 },
  async (t) => {
    const live = await start({
      port: 0,
      interval: 160,
      env: { DB_PATH: ":memory:" },
      model: () => new Promise(() => {}),
    });
    t.after(() => live.stop());
    await measure(client(live).origin);
  },
);
test("A replacement simulator catches the previous writer during a rolling deployment", async (t) => {
  const env = {
    DB_PATH: join(mkdtempSync(join(tmpdir(), "kb-rolling-")), "live.sqlite"),
  };
  const options = { port: 0, interval: 0, env, seed: 0 };
  const primary = await start(options);
  const replacement = await start(options);
  t.after(async () => {
    await replacement.stop();
    await primary.stop();
  });
  for (let i = 0; i < 7; i++) await primary.tick("1");
  await replacement.tick("6");
  assert.deepEqual(replacement.info(), primary.info());

  await replacement.tick("4");
  assert.equal(replacement.info().runs, 11);
});
