import { WebSocketServer } from "ws";
import { channel } from "./relay.js";
import { cursor } from "../http/validation.js";
export function createHub(server, { publisher, info, history }) {
  const hub = new WebSocketServer({ noServer: true, maxPayload: 2048 });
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
        const until = info().seq;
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
  return {
    broadcast,
    stop() {
      clearInterval(heartbeat);
      publisher?.disconnect();
      for (const ws of hub.clients) ws.terminate();
    },
  };
}
