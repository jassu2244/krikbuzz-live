export const teams = [
  [
    "Y. Jaiswal",
    "S. Gill",
    "S. Yadav",
    "T. Varma",
    "H. Pandya",
    "R. Singh",
    "A. Patel",
    "K. Yadav",
    "J. Bumrah",
    "A. Singh",
    "M. Siraj",
  ],
  [
    "T. Head",
    "M. Marsh",
    "J. Inglis",
    "G. Maxwell",
    "T. David",
    "M. Stoinis",
    "P. Cummins",
    "M. Starc",
    "A. Zampa",
    "J. Hazlewood",
    "N. Ellis",
  ],
];
export const buckets = ["0-5", "6-10", "11+"];
export const bucket = (r) => buckets[r <= 5 ? 0 : r <= 10 ? 1 : 2];
export const points = (guess, runs) =>
  [10, 3, 0][Math.abs(buckets.indexOf(guess) - buckets.indexOf(bucket(runs)))];
export function draw() {
  const n = Math.random();
  return n < 0.042
    ? "Wd"
    : n < 0.06
      ? "Nb"
      : n < 0.103
        ? "W"
        : n < 0.4
          ? "0"
          : n < 0.73
            ? "1"
            : n < 0.83
              ? "2"
              : n < 0.84
                ? "3"
                : n < 0.95
                  ? "4"
                  : "6";
}
export function initial(round = 1, innings = 1, target = null, seq = 0) {
  return {
    round,
    innings,
    target,
    seq,
    team: innings === 1 ? "IND" : "AUS",
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: "0.0",
    runRate: 0,
    over: 1,
    overRuns: 0,
    extras: 0,
    batters: [],
    strike: 0,
    other: 1,
    ended: false,
  };
}
export function next(s) {
  if (!s.ended) return s;
  return s.innings === 1
    ? initial(s.round, 2, s.runs + 1, s.seq)
    : initial(s.round + 1, 1, null, s.seq);
}
export function market(s) {
  if (s.ended || s.over === 20) return null;
  return { round: s.round, innings: s.innings, over: s.over + 1 };
}
export function play(previous, outcome, at = Date.now()) {
  const state = structuredClone(next(previous));
  const s = state;
  const squad = teams[s.innings - 1];
  const legal = !["Wd", "Nb"].includes(outcome);
  const wicket = outcome === "W";
  const runs = legal ? Number(outcome) || 0 : 1;
  const over = Math.floor(s.legalBalls / 6) + 1;
  const bowler = teams[2 - s.innings][10 - ((over - 1) % 5)];
  const batter = squad[s.strike];
  for (const i of [s.strike, s.other])
    s.batters[i] ??= { name: squad[i], runs: 0, balls: 0, fours: 0, sixes: 0 };
  const player = s.batters[s.strike];
  s.seq++;
  s.runs += runs;
  s.overRuns = (s.over === over ? s.overRuns : 0) + runs;
  s.over = over;
  if (legal) {
    s.legalBalls++;
    player.balls++;
    player.runs += runs;
    if (runs === 4) player.fours++;
    if (runs === 6) player.sixes++;
    if (wicket) {
      s.wickets++;
      player.out = bowler;
      s.strike = s.wickets + 1;
    }
    if (runs % 2) [s.strike, s.other] = [s.other, s.strike];
  } else s.extras++;
  const overEnd = legal && s.legalBalls % 6 === 0;
  if (overEnd) [s.strike, s.other] = [s.other, s.strike];
  s.overs = Math.floor(s.legalBalls / 6) + "." + (s.legalBalls % 6);
  s.runRate = s.legalBalls
    ? Number(((s.runs * 6) / s.legalBalls).toFixed(2))
    : 0;
  s.ended =
    s.legalBalls === 120 ||
    s.wickets === 10 ||
    (s.target !== null && s.runs >= s.target);
  if (s.ended && s.target)
    s.result =
      s.runs >= s.target
        ? "Australia win by " + (10 - s.wickets) + " wickets"
        : s.runs === s.target - 1
          ? "Match tied"
          : "India win by " + (s.target - 1 - s.runs) + " runs";
  const ball = {
    type: "ball",
    matchId: "demo",
    seq: s.seq,
    round: s.round,
    innings: s.innings,
    over,
    ball: (previous.ended ? 0 : previous.legalBalls % 6) + 1,
    outcome,
    runs,
    wicket,
    legal,
    batter,
    bowler,
    at,
    overEnd,
    score: {
      runs: s.runs,
      wickets: s.wickets,
      overs: s.overs,
      runRate: s.runRate,
      legalBalls: s.legalBalls,
    },
    ended: s.ended,
  };
  return { state, ball };
}
