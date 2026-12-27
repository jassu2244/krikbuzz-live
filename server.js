import express from "express";
import { createServer } from "node:http";
import {
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";
import Redis from "ioredis";
import { channel } from "./relay.js";
import { connect } from "./db.js";
import { notifications, validSubscription } from "./push.js";
import { initial, play, market, draw, buckets, points } from "./game.js";
import { modelFrom, ask, blocked, commentary, line, summary } from "./ai.js";

const derive = promisify(scrypt);
const digest = (token) => createHash("sha256").update(token).digest("hex");
function fail(status, message) {
  throw Object.assign(Error(message), { status });
}
function input(value, max) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    fail(400, "Enter between 1 and " + max + " characters.");
  return value.trim();
}
function cursor(value = "0") {
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value) ||
    !Number.isSafeInteger(+value)
  )
    fail(400, "Invalid sequence.");
  return +value;
}
function hydrate(rows) {
  if (!rows.length) return { state: initial(), balls: [] };
  let state = initial(rows[0].game, 1, null, rows[0].seq - 1);
  const balls = [];
  for (const row of rows) {
    const event = play(state, row.outcome, +row.stamp);
    state = event.state;
    balls.push({ ...event.ball, commentary: row.line });
  }
  return { state, balls };
}
export async function start({
  env = process.env,
  port = Number(env.PORT || 3000),
  interval = 2600,
  seed = 38,
  model = modelFrom(env),
  publisher = env.REDIS_URL
    ? new Redis(env.REDIS_URL, { enableOfflineQueue: false })
    : null,
} = {}) {
  publisher?.on("error", () => console.warn("Redis unavailable"));
  const {
    query: q,
    serial,
    transaction,
    close,
  } = await connect(env.DATABASE_URL, env.DB_PATH);
  const push = await notifications({ query: q, serial }, env);
  const app = express();
  const server = createServer(app);
  const hub = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  app.disable("x-powered-by");
  app.use(express.json({ limit: "8kb" }));
  app.use((req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set(
      "Content-Security-Policy",
      "default-src 'self'; connect-src 'self' ws: wss:; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    );
    if (req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
    next();
  });
  app.use(express.static("public"));
  app.use("/icons", express.static("node_modules/lucide-static/icons"));
  app.get("/body.woff2", (_, res) =>
    res.sendFile(
      resolve(
        "node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2",
      ),
    ),
  );
  app.get("/score.woff2", (_, res) =>
    res.sendFile(
      resolve(
        "node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2",
      ),
    ),
  );
  let { state, balls } = hydrate(
    await q(
      "SELECT * FROM balls WHERE game=(SELECT MAX(game) FROM balls) ORDER BY seq",
    ),
  );
  let recap = (
    await q(
      "SELECT content FROM summaries ORDER BY game DESC,innings DESC LIMIT 1",
    )
  )[0];
  recap = recap ? JSON.parse(recap.content) : null;
  const info = () => ({
    id: "demo",
    name: "India vs Australia",
    ...state,
    nextOver: market(state),
    recap,
  });
  function send(ws, data) {
    if (ws.readyState !== 1) return;
    if (ws.bufferedAmount > 4e6) return ws.terminate();
    ws.send(data);
  }
  function broadcast(event) {
    const data = JSON.stringify(event);
    publisher?.publish(channel, data).catch(() => {});
    for (const ws of hub.clients) {
      if (ws.pending) ws.pending.push(event);
      else send(ws, data);
    }
  }
  const board = () =>
    q(
      "SELECT users.id,users.name, SUM(points) AS points,COUNT(points) AS played FROM predictions JOIN users ON users.id=uid GROUP BY users.id,users.name ORDER BY SUM(points) DESC NULLS LAST,users.name,users.id LIMIT 100",
    ).then((rows) =>
      rows.map((r) => ({ ...r, points: +r.points, played: +r.played })),
    );
  const recent = () =>
    q(
      "SELECT chat.id,users.name,body AS text,stamp AS at FROM chat JOIN users ON users.id=uid ORDER BY stamp DESC LIMIT 60",
    ).then((rows) => rows.reverse().map((r) => ({ ...r, at: +r.at })));
  // Page on complete games, so only a bounded chunk of derived scorecards is in memory.
  async function* history(since, until) {
    if (since >= until) return;
    if (balls.length && since >= balls[0].seq - 1) {
      yield balls.filter((ball) => ball.seq > since && ball.seq <= until);
      return;
    }
    let game = await serial(
      async () =>
        (
          await q(
            "SELECT game FROM balls WHERE seq>? AND seq<=? ORDER BY seq LIMIT 1",
            since,
            until,
          )
        )[0]?.game,
    );
    while (game) {
      const rows = await serial(() =>
        q(
          "SELECT * FROM balls WHERE game>=? AND game<? AND seq<=? ORDER BY seq",
          game,
          game + 4,
          until,
        ),
      );
      if (!rows.length) return;
      yield hydrate(rows).balls.filter((b) => b.seq > since);
      if (rows.at(-1).seq === until) return;
      game += 4;
    }
  }
  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname !== "/ws" || url.searchParams.get("matchId") !== "demo")
        return socket.destroy();
      const since = cursor(url.searchParams.get("since") ?? "0");
      hub.handleUpgrade(req, socket, head, (ws) => {
        ws.on("error", () => ws.terminate());
        ws.alive = true;
        ws.on("pong", () => (ws.alive = true));
        ws.pending = [];
        const until = state.seq;
        async function replay() {
          for await (const page of history(since, until)) {
            for (const ball of page) {
              while (ws.readyState === 1 && ws.bufferedAmount > 512000)
                await new Promise((r) => setTimeout(r, 20));
              if (ws.readyState !== 1) return;
              send(ws, JSON.stringify(ball));
            }
          }
          for (const event of ws.pending)
            if (event.type !== "ball" || event.seq > until)
              send(ws, JSON.stringify(event));
          ws.pending = null;
          send(ws, JSON.stringify({ type: "sync", match: info() }));
        }
        replay().catch(() => ws.terminate());
      });
    } catch {
      socket.destroy();
    }
  });
  const heartbeat = setInterval(() => {
    for (const ws of hub.clients) {
      if (!ws.alive) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, 20000);
  const report = (e) =>
    console.error("Background operation failed", e.code || e.name);
  async function refine(ball) {
    const text = await commentary(ball, model);
    if (!text || text === ball.commentary) return;
    await serial(async () => {
      await q("UPDATE balls SET line=? WHERE seq=?", text, ball.seq);
      ball.commentary = text;
      broadcast({ type: "commentary", seq: ball.seq, commentary: text });
    });
  }
  async function finish(s, events) {
    const result = {
      round: s.round,
      innings: s.innings,
      highlights: await summary(s, events, model),
    };
    await serial(async () => {
      await q(
        "INSERT INTO summaries VALUES(?,?,?) ON CONFLICT(game,innings) DO UPDATE SET content=excluded.content",
        s.round,
        s.innings,
        JSON.stringify(result),
      );
      recap = result;
      broadcast({ type: "summary", recap });
    });
  }
  function tick(outcome = draw(), at = Date.now(), warm = false) {
    return serial(async () => {
      const { state: s, ball: b } = play(state, outcome, at);
      b.commentary = line(b, b.seq % 3);
      const settle = b.overEnd || s.ended;
      let inserted = false;
      const save = async () => {
        const result = await q(
          "INSERT INTO balls VALUES(?,?,?,?,?,?) ON CONFLICT(seq) DO NOTHING RETURNING seq",
          b.seq,
          b.round,
          b.innings,
          outcome,
          at,
          b.commentary,
        );
        inserted = result.length === 1;
      };
      if (settle)
        await transaction(async () => {
          await save();
          if (!inserted) return;
          await q(
            "UPDATE predictions SET points=CAST(CASE bucket WHEN ? THEN ? WHEN ? THEN ? ELSE ? END AS INTEGER) WHERE game=? AND innings=? AND ov=? AND points IS NULL",
            buckets[0],
            points(buckets[0], s.overRuns),
            buckets[1],
            points(buckets[1], s.overRuns),
            points(buckets[2], s.overRuns),
            s.round,
            s.innings,
            s.over,
          );
          if (s.ended)
            await q(
              "DELETE FROM predictions WHERE game=? AND innings=? AND points IS NULL",
              s.round,
              s.innings,
            );
        });
      else await save();
      // During a rolling deploy the old process may have committed this seq.
      // Adopt the durable events instead of retrying the same unique key forever.
      if (!inserted) {
        const rows = await q(
          "SELECT * FROM balls WHERE seq>? ORDER BY seq",
          state.seq,
        );
        for (const row of rows) {
          const event = play(state, row.outcome, Number(row.stamp));
          if (event.state.round !== state.round) balls = [];
          state = event.state;
          event.ball.commentary = row.line;
          balls.push(event.ball);
          broadcast(event.ball);
          broadcast({ type: "state", match: info() });
        }
        return balls.at(-1);
      }
      if (state.round !== s.round) {
        balls = [];
        serial(() => q("DELETE FROM alerts WHERE game<?", s.round)).catch(
          report,
        );
      }
      state = s;
      balls.push(b);
      broadcast(b);
      broadcast({ type: "state", match: info() });
      if (model && !warm) refine(b).catch(report);
      if (b.wicket && !warm) push.notify(b).catch(report);
      if (s.ended)
        finish(
          s,
          balls.filter((x) => x.innings === s.innings),
        ).catch(report);
      if (settle && !warm)
        broadcast({ type: "leaderboard", leaderboard: await board() });
      return b;
    });
  }
  if (!state.seq)
    for (let n = seed; n > 0; n--)
      await tick(draw(), Date.now() - n * 2600, true);
  const timer = interval && setInterval(() => tick().catch(report), interval);
  const limits = new Map();
  function limit(id, n, span) {
    const now = Date.now();
    const times = (limits.get(id) || []).filter((t) => now - t < span);
    if (times.length >= n) fail(429, "Slow down and try again shortly.");
    times.push(now);
    limits.set(id, times);
  }
  const cleanup = setInterval(() => {
    for (const [key, times] of limits)
      if (times.at(-1) < Date.now() - 60000) limits.delete(key);
    serial(() => q("DELETE FROM sessions WHERE expires<?", Date.now())).catch(
      report,
    );
  }, 60000);
  async function create(email, password, name, role) {
    const salt = randomBytes(16).toString("hex");
    const hash =
      salt + ":" + (await derive(password, salt, 64)).toString("hex");
    const id = randomUUID();
    const rows = await serial(() =>
      q(
        "INSERT INTO users VALUES(?,?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id",
        id,
        email,
        name,
        hash,
        role,
      ),
    );
    if (!rows.length) fail(409, "Email already registered.");
    return { id, email, name, role };
  }
  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD?.length >= 12) {
    const email = env.ADMIN_EMAIL.trim().toLowerCase();
    if (
      !(await serial(() => q("SELECT id FROM users WHERE email=?", email)))
        .length
    )
      await create(email, env.ADMIN_PASSWORD, "Scorer", "admin");
  }
  app.get("/api/health", async (_, res) => {
    await serial(() => q("SELECT 1"));
    res.json({ status: "ok" });
  });
  app.post(["/api/auth/signup", "/api/auth/login"], async (req, res) => {
    limit("auth" + req.ip, 40, 60000);
    const email = input(req.body?.email, 254).toLowerCase();
    const password = req.body.password;
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 256
    )
      fail(400, "Use a valid email and at least 8 password characters.");
    let user;
    if (req.path.endsWith("signup"))
      user = await create(email, password, input(req.body.name, 36), "fan");
    else {
      const row = (
        await serial(() => q("SELECT * FROM users WHERE email=?", email))
      )[0];
      const [salt, hash] = (row?.hash || "dummy:").split(":");
      const test = await derive(password, salt, 64);
      if (!row || !timingSafeEqual(test, Buffer.from(hash, "hex")))
        fail(401, "Incorrect email or password.");
      user = { id: row.id, email, name: row.name, role: row.role };
    }
    const token = randomBytes(32).toString("hex");
    await serial(() =>
      q(
        "INSERT INTO sessions VALUES(?,?,?)",
        digest(token),
        user.id,
        Date.now() + 604800000,
      ),
    );
    res.json({ token, user });
  });
  async function auth(req, res, next) {
    const token = req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    const user =
      token &&
      (
        await serial(() =>
          q(
            "SELECT users.id,name,role FROM users JOIN sessions ON users.id=uid WHERE digest=? AND expires>?",
            digest(token),
            Date.now(),
          ),
        )
      )[0];
    if (!user) fail(401, "Sign in to continue.");
    req.user = user;
    req.digest = digest(token);
    next();
  }
  app.post("/api/auth/logout", auth, async (req, res) => {
    await serial(() => q("DELETE FROM alerts WHERE uid=?", req.user.id));
    await serial(() => q("DELETE FROM sessions WHERE digest=?", req.digest));
    res.json({ ok: true });
  });
  app.get("/api/matches", (_, res) => res.json({ matches: [info()] }));
  const api = express.Router();
  app.use("/api/matches/demo", api);
  api.get("/status", (_, res) =>
    res.json({
      storage: env.DATABASE_URL ? "postgres" : "sqlite",
      ai: model?.status || "local",
      seq: state.seq,
    }),
  );
  api.get("/alerts", auth, async (req, res) => {
    const active = await serial(() =>
      q(
        "SELECT game FROM alerts WHERE uid=? AND game=?",
        req.user.id,
        state.round,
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
          state.round,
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
        balls,
        chat: await recent(),
        leaderboard: await board(),
      }),
    ),
  );
  api.get("/balls", async (req, res) => {
    const since = cursor(req.query.since);
    res.type("json").write('{"balls":[');
    let comma = "";
    for await (const page of history(since, state.seq)) {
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
      const open = market(state);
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
        state.round,
        innings,
        over,
        bucket,
        state.seq,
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
    const { seq, round } = state;
    res.json({
      answer: await ask(question, state, balls.slice(), model),
      seq,
      round,
    });
  });
  api.post("/simulate", auth, async (req, res) => {
    if (req.user.role !== "admin") fail(403, "Admin only.");
    res.json(await tick());
  });
  app.use((_, res) => res.status(404).json({ error: "Not found." }));
  app.use((e, req, res, next) => {
    if (res.headersSent) return next(e);
    if (!e.status) report(e);
    res
      .status(e.status || 500)
      .json({ error: e.status ? e.message : "Service unavailable." });
  });
  await new Promise((ok, no) => server.once("error", no).listen(port, ok));
  return {
    server,
    tick,
    info,
    async stop() {
      clearInterval(timer);
      clearInterval(cleanup);
      clearInterval(heartbeat);
      publisher?.disconnect();
      for (const ws of hub.clients) ws.terminate();
      await new Promise((ok) => server.close(ok));
      await serial(close);
    },
  };
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const live = await start();
  console.log("Krikbuzz Live on port", live.server.address().port);
}
