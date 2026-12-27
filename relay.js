// Optional fan-out process. Only the primary may advance the simulation.
import Redis from "ioredis";
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { WebSocketServer } from "ws";
import { pathToFileURL } from "node:url";
export const channel = "krikbuzz:demo:v1";
export async function relay(origin, subscriber, port = 3001) {
  const primary = new URL(origin);
  const request = primary.protocol === "https:" ? httpsRequest : httpRequest;
  const server = createServer((req, res) => {
    const upstream = request(
      primary,
      {
        method: req.method,
        path: req.url,
        headers: { ...req.headers, host: primary.host },
      },
      (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  const hub = new WebSocketServer({ noServer: true, maxPayload: 2048 });
  let ready = false;
  function send(ws, event) {
    if (ws.readyState !== 1) return;
    if (ws.bufferedAmount > 4000000) return ws.terminate();
    ws.send(JSON.stringify(event));
  }
  function forward(ws, event) {
    if (event.type === "ball") {
      if (event.seq <= ws.seq) return;
      if (event.seq !== ws.seq + 1) return ws.terminate();
      ws.seq = event.seq;
    }
    if (event.type === "state" && event.match.seq <= ws.cutoff) return;
    send(ws, event);
  }
  subscriber.on("message", (topic, data) => {
    if (topic !== channel) return;
    const event = JSON.parse(data);
    for (const ws of hub.clients) {
      if (ws.backlog) ws.backlog.push(event);
      else forward(ws, event);
    }
  });
  subscriber.on("error", () => console.warn("Redis relay disconnected"));
  subscriber.on("close", () => {
    ready = false;
    for (const ws of hub.clients) ws.terminate();
  });
  const subscribe = async () => {
    await subscriber.subscribe(channel);
    ready = true;
  };
  await subscribe();
  subscriber.on("ready", () => subscribe().catch(() => {}));
  async function read(path) {
    const res = await fetch(new URL(path, primary), {
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw Error("Replay unavailable");
    return res.json();
  }
  async function bootstrap(ws, since) {
    // Subscribe first. Discard the overlap between the durable history and pub/sub.
    ws.backlog = [];
    ws.seq = since;
    const { matches } = await read("/api/matches");
    const match = matches[0];
    ws.cutoff = match.seq;
    if (since < match.seq) {
      const { balls } = await read("/api/matches/demo/balls?since=" + since);
      for (const ball of balls) {
        if (ball.seq > match.seq) break;
        if (ws.readyState !== 1) return;
        forward(ws, ball);
      }
    }
    send(ws, { type: "sync", match });
    for (const event of ws.backlog) forward(ws, event);
    ws.backlog = null;
  }
  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url, primary);
      const since = url.searchParams.get("since") ?? "0";
      if (
        !ready ||
        url.pathname !== "/ws" ||
        url.searchParams.get("matchId") !== "demo" ||
        !/^\d+$/.test(since) ||
        !Number.isSafeInteger(+since)
      )
        return socket.destroy();
      hub.handleUpgrade(req, socket, head, (ws) => {
        ws.on("error", () => ws.terminate());
        bootstrap(ws, +since).catch(() => ws.terminate());
      });
    } catch {
      socket.destroy();
    }
  });
  await new Promise((ok, no) => server.once("error", no).listen(port, ok));
  return {
    server,
    async stop() {
      for (const ws of hub.clients) ws.terminate();
      subscriber.disconnect();
      await new Promise((ok) => server.close(ok));
    },
  };
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.REDIS_URL || !process.env.PRIMARY_URL)
    throw Error("Set REDIS_URL and PRIMARY_URL");
  await relay(
    process.env.PRIMARY_URL,
    new Redis(process.env.REDIS_URL),
    Number(process.env.PORT || 3001),
  );
}
