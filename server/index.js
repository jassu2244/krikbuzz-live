import express from "express";
import { createServer } from "node:http";
import { registerMatches } from "./http/matches.js";
import { fail } from "./http/validation.js";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import Redis from "ioredis";
import { createHub } from "./realtime/hub.js";
import { registerAuth } from "./http/auth.js";
import { connect } from "./database.js";
import { notifications } from "./services/push.js";
import { initial, play, market, draw, buckets, points } from "./domain/game.js";
import { modelFrom, commentary, line, summary } from "./services/ai.js";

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
  const hub = createHub(server, { publisher, info, history });
  const { broadcast } = hub;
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
  const auth = await registerAuth(app, { q, serial, limit, env });
  app.get("/api/health", async (_, res) => {
    await serial(() => q("SELECT 1"));
    res.json({ status: "ok" });
  });
  const match = {
    get state() {
      return state;
    },
    get balls() {
      return balls;
    },
    info,
    history,
    tick,
    board,
    recent,
    broadcast,
  };
  registerMatches(app, { match, auth, q, serial, limit, env, push, model });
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
      hub.stop();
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
