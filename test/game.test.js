import assert from "node:assert/strict";
import test from "node:test";
import { initial, play, points, market } from "../server/domain/game.js";
import {
  ask,
  blocked,
  refusal,
  summary,
  commentary,
} from "../server/services/ai.js";
function simulate(outcomes) {
  let state = initial(),
    balls = [];
  for (const outcome of outcomes) {
    const event = play(state, outcome);
    balls.push({ ...event.ball, commentary: "Test" });
    state = event.state;
  }
  return { state, balls };
}
test("Extras score, do not consume a legal ball, and lock an over immediately", () => {
  const { state: s, balls } = simulate([
    "Wd",
    "Nb",
    "1",
    "4",
    "0",
    "W",
    "1",
    "6",
    "Wd",
  ]);
  assert.equal(s.overs, "1.0");
  assert.equal(s.extras, 3);
  assert.equal(s.runRate, 15);
  assert.equal(s.overRuns, 1);
  assert.equal(balls[7].overEnd, true);
  assert.equal(balls[8].over, 2);
  assert.equal(market(s).over, 3);
  assert.equal(s.batters[1].out, balls[5].bowler);
  assert.equal(s.batters.reduce((n, p) => n + p.runs, 0) + s.extras, s.runs);
});
test("A legal T20 ends after 120, chase closes early, new game keeps the cursor", () => {
  const { state: s, balls } = simulate([...Array(120).fill("0"), "Wd", "4"]);
  assert.equal(balls[119].score.overs, "20.0");
  assert.equal(balls[120].ended, true);
  assert.equal(s.round, 2);
  assert.equal(s.seq, 122);
  assert.equal(s.runs, 4);
  assert.equal(simulate(Array(10).fill("W")).state.ended, true);
});
test("Scoring thresholds and adjacency", () => {
  for (const [runs, result] of [
    [0, [10, 3, 0]],
    [5, [10, 3, 0]],
    [6, [3, 10, 3]],
    [10, [3, 10, 3]],
    [11, [0, 3, 10]],
  ])
    assert.deepEqual(
      ["0-5", "6-10", "11+"].map((b) => points(b, runs)),
      result,
    );
});
test("Answers grounded in match-wide scores and refusal on unknown facts", async () => {
  const { state, balls } = simulate(["6", "1", "0", "4"]);
  assert.match(
    await ask("Who is the top scorer?", state, balls),
    /Jaiswal with 7/,
  );
  assert.equal(await ask("What is the weather?", state, balls), refusal);
  assert.equal(await ask("Who won in 1998?", state, balls), refusal);
  assert.equal((await summary(state, balls, async () => "2")).length, 3);
  assert.match(await commentary(balls[0], async () => "21"), /six/i);
  assert.equal(await blocked("good innings", async () => "block"), true);
  assert.equal(await blocked("good innings", async () => "allow"), false);
});
