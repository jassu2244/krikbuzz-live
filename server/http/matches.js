import express from "express";
import { randomUUID } from "node:crypto";
import { fail, input, cursor } from "./validation.js";
import { validSubscription } from "../services/push.js";
import { market, buckets } from "../domain/game.js";
import { ask, blocked } from "../services/ai.js";
export function registerMatches(
  app,
  { match, auth, q, serial, limit, env, push, model },
) {
  const { info, history, tick, board, recent, broadcast } = match;
  app.get("/api/matches", (_, res) => res.json({ matches: [info()] }));
  const api = express.Router();
  app.use("/api/matches/demo", api);
  api.get("/status", (_, res) =>
    res.json({
      storage: env.DATABASE_URL ? "postgres" : "sqlite",
      ai: model?.status || "local",
      seq: match.state.seq,
    }),
  );
  api.get("/alerts", auth, async (req, res) => {
    const active = await serial(() =>
      q(
        "SELECT game FROM alerts WHERE uid=? AND game=?",
        req.user.id,
        match.state.round,
      ),
    );
    res.json({ publicKey: push.publicKey, active: !!active.length });
  });
  api.post("/alerts", auth, async (req, res) => {
    const sub = req.body?.subscription;
    if (sub === null)
      await serial(() => q("DELETE FROM alerts WHERE uid=?", req.user.id));
    else {
      if (!validSubscription(sub)) fail(400, "Unsupported push subscription.");
      await serial(() =>
        q(
          "INSERT INTO alerts VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET game=excluded.game,subscription=excluded.subscription",
          req.user.id,
          match.state.round,
          JSON.stringify(sub),
        ),
      );
    }
    res.json({ active: !!sub });
  });
  api.get("/snapshot", async (_, res) =>
    serial(async () =>
      res.json({
        match: info(),
        balls: match.balls,
        chat: await recent(),
        leaderboard: await board(),
      }),
    ),
  );
  api.get("/balls", async (req, res) => {
    const since = cursor(req.query.since);
    res.type("json").write('{"balls":[');
    let comma = "";
    for await (const page of history(since, match.state.seq)) {
      if (res.destroyed) return;
      const ready = res.write(comma + JSON.stringify(page).slice(1, -1));
      comma = ",";
      if (!ready)
        await new Promise((resolve) => {
          res.once("drain", resolve);
          res.once("close", resolve);
        });
    }
    res.end("]}");
  });
  api.get("/leaderboard", async (_, res) =>
    res.json({ leaderboard: await serial(board) }),
  );
  api.get("/chat", async (_, res) => res.json({ chat: await serial(recent) }));
  api.get("/predictions", auth, async (req, res) =>
    res.json({
      predictions: await serial(() =>
        q(
          "SELECT game AS round,innings,ov AS over_number,bucket,points FROM predictions WHERE uid=? ORDER BY game DESC,innings DESC,ov DESC LIMIT 12",
          req.user.id,
        ),
      ),
    }),
  );
  api.post("/predictions", auth, async (req, res) => {
    const { innings, over, bucket, round } = req.body || {};
    if (
      !buckets.includes(bucket) ||
      ![1, 2].includes(innings) ||
      !Number.isInteger(over) ||
      over < 1 ||
      over > 20
    )
      fail(400, "Invalid prediction.");
    await serial(async () => {
      const open = market(match.state);
      if (
        !open ||
        innings !== open.innings ||
        over !== open.over ||
        (round !== undefined && round !== open.round)
      )
        fail(409, "This over is locked. Pick the next over.");
      const rows = await q(
        "INSERT INTO predictions SELECT ?,?,?,?,?,NULL WHERE NOT EXISTS(SELECT 1 FROM balls WHERE seq>?) ON CONFLICT DO NOTHING RETURNING uid",
        req.user.id,
        match.state.round,
        innings,
        over,
        bucket,
        match.state.seq,
      );
      if (!rows.length) fail(409, "Pick already made or over locked.");
      res.json({ ...open, bucket });
    });
  });
  api.post("/chat", auth, async (req, res) => {
    const text = input(req.body?.text, 280);
    limit("chat" + req.user.id, 5, 10000);
    if (await blocked(text, model))
      fail(422, "Keep it friendly. This message was blocked.");
    await serial(async () => {
      const msg = {
        type: "chat",
        id: randomUUID(),
        name: req.user.name,
        text,
        at: Date.now(),
      };
      await q(
        "INSERT INTO chat VALUES(?,?,?,?)",
        msg.id,
        req.user.id,
        text,
        msg.at,
      );
      broadcast(msg);
      res.json(msg);
    });
  });
  api.post("/ask", async (req, res) => {
    limit("ask" + req.ip, 60, 60000);
    const question = input(req.body?.question, 240);
    const { seq, round } = match.state;
    res.json({
      answer: await ask(question, match.state, match.balls.slice(), model),
      seq,
      round,
    });
  });
  api.post("/simulate", auth, async (req, res) => {
    if (req.user.role !== "admin") fail(403, "Admin only.");
    res.json(await tick());
  });
}
