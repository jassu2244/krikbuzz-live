import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { connect } from "../server/database.js";
import { notifications, validSubscription } from "../server/services/push.js";
import {
  modelFrom,
  summary,
  commentary,
  ask,
  blocked,
  refusal,
} from "../server/services/ai.js";
import { initial, play } from "../server/domain/game.js";
test("A provider can compose commentary but cannot inject arbitrary answer text", async (t) => {
  let requests = 0;
  const mock = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    requests++;
    const content = data.calls
      ? "21"
      : Array.isArray(data)
        ? "0"
        : typeof data === "string"
          ? "block"
          : "999 runs by a fictional player";
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  mock.listen(0);
  await once(mock, "listening");
  t.after(() => mock.close());
  const model = modelFrom({
    LLM_URL: "http://127.0.0.1:" + mock.address().port,
    LLM_API_KEY: "test-only",
  });
  const { state, ball } = play(initial(), "4");
  assert.match(await commentary(ball, model), /gets four/);
  await commentary(ball, model);
  assert.equal(requests, 1);
  const other = play(state, "1");
  const first = await summary(state, [ball], model);
  const second = await summary(other.state, [ball, other.ball], model);
  assert.equal(requests, 2);
  assert.match(first[0], /4\/0/);
  assert.match(second[0], /5\/0/);
  assert.equal(await blocked("out of context", model), true);
  assert.equal(
    await ask("What is the score?", state, [ball], model),
    "IND are 4/0 after 0.1 overs.",
  );
  assert.equal(await ask("Who is the umpire?", state, [ball], model), refusal);
});
test("Push is limited to one match, with expired browser subscriptions removed", async (t) => {
  const db = await connect(null, ":memory:");
  t.after(() => db.close());
  const sub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/example",
    keys: { auth: "a".repeat(22), p256dh: "b".repeat(87) },
  };
  assert.equal(validSubscription(sub), true);
  assert.equal(
    validSubscription({ ...sub, endpoint: "https://example.org" }),
    false,
  );
  const calls = [];
  const push = await notifications(db, {}, async (_, payload) => {
    calls.push(JSON.parse(payload));
    throw Object.assign(Error("Expired"), { statusCode: 410 });
  });
  await db.query(
    "INSERT INTO alerts VALUES(?,?,?)",
    "test",
    1,
    JSON.stringify(sub),
  );
  const { ball } = play(initial(), "W");
  await push.notify({ ...ball, round: 2 });
  await push.notify(ball);
  await push.notify(ball);
  assert.equal(calls.length, 1);
  assert.match(calls[0].title, /Jaiswal/);
  assert.equal(push.publicKey, (await notifications(db, {})).publicKey);
});
