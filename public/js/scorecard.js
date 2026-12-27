import { $, esc, html, say, badge } from "./dom.js";
export function setupScorecard(getSnapshot) {
  let pinned = null,
    inningsKey = "";
  $("latest").onclick = () => {
    pinned = null;
    renderTempo();
  };
  function renderTempo() {
    const { match: s, balls } = getSnapshot();
    const key = s.round + "-" + s.innings;
    if (key !== inningsKey) {
      pinned = null;
      inningsKey = key;
    }
    const overs = [];
    for (const b of balls) {
      if (b.innings !== s.innings) continue;
      const row = (overs[b.over - 1] ??= { runs: 0, wickets: 0, balls: [] });
      row.runs += b.runs;
      row.wickets += Number(b.wicket);
      row.balls.push(b);
    }
    if (!overs.length) return;
    const selectedOver = pinned ?? overs.length;
    const max = Math.max(12, ...overs.map((o) => o.runs));
    say("team", s.team + " · Runs per over");
    const container = $("bars");
    for (let i = 0; i < 20; i++) {
      const row = overs[i];
      let button = container.children[i];
      if (!button) {
        button = document.createElement("button");
        button.onclick = () => {
          pinned = i + 1;
          renderTempo();
        };
        container.append(button);
      }
      button.disabled = !row;
      const height = row ? Math.max(3, Math.round((56 * row.runs) / max)) : 1;
      const label =
        "Over " +
        (i + 1) +
        (row ? " · " + row.runs + " runs · " + row.wickets + " wickets" : "");
      button.title = label;
      button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", i + 1 === selectedOver);
      button.innerHTML =
        '<svg viewBox="0 0 12 70" aria-hidden="true"><rect x="1" y="' +
        (70 - height) +
        '" width="10" height="' +
        height +
        '" rx="2"/>' +
        (row?.wickets
          ? '<circle cx="6" cy="' + (63 - height) + '" r="3.4" fill="#ce3244"/>'
          : "") +
        "</svg>" +
        (i + 1);
    }
    const row = overs[selectedOver - 1];
    say(
      "overInfo",
      "Over " +
        selectedOver +
        " · " +
        row.runs +
        " runs · " +
        row.wickets +
        " wkts",
    );
    $("latest").disabled = !pinned;
    html("replay", row.balls.map(badge).join(""));
  }
  function renderCard() {
    renderTempo();
    const { match: s, balls } = getSnapshot();
    let out = "";
    for (const innings of s.innings === 1 ? [1] : [2, 1]) {
      const events = balls.filter((b) => b.innings === innings),
        score = events.at(-1)?.score;
      if (!score) continue;
      const players = new Map(),
        bowlers = new Map();
      let extras = 0;
      for (const b of events) {
        const p = players.get(b.batter) || {
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
        };
        const bowler = bowlers.get(b.bowler) || {
          balls: 0,
          runs: 0,
          wickets: 0,
        };
        bowler.runs += b.runs;
        if (b.legal) {
          p.runs += b.runs;
          p.balls++;
          bowler.balls++;
        } else extras++;
        if (b.wicket) {
          p.out = b.bowler;
          bowler.wickets++;
        }
        if (b.runs === 4) p.fours++;
        if (b.runs === 6) p.sixes++;
        players.set(b.batter, p);
        bowlers.set(b.bowler, bowler);
      }
      out +=
        "<h2>" +
        (innings === 1 ? "India" : "Australia") +
        " · " +
        score.runs +
        "/" +
        score.wickets +
        " (" +
        score.overs +
        ")</h2><table><tr><th>Batting</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>";
      for (const [name, p] of players)
        out +=
          "<tr><td>" +
          name +
          "<small>" +
          (p.out ? "b " + p.out : "not out") +
          "</small></td><td><b>" +
          p.runs +
          "</b></td><td>" +
          p.balls +
          "</td><td>" +
          p.fours +
          "</td><td>" +
          p.sixes +
          "</td><td>" +
          (p.balls ? ((100 * p.runs) / p.balls).toFixed(1) : "–") +
          "</td></tr>";
      out +=
        "<tr><td>Extras</td><td>" +
        extras +
        '</td><td colspan="4"></td></tr></table><table><tr><th>Bowling</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr>';
      for (const [name, p] of bowlers)
        out +=
          "<tr><td>" +
          name +
          "</td><td>" +
          Math.floor(p.balls / 6) +
          "." +
          (p.balls % 6) +
          "</td><td>" +
          p.runs +
          "</td><td>" +
          p.wickets +
          "</td><td>" +
          (p.balls ? ((6 * p.runs) / p.balls).toFixed(2) : "–") +
          "</td></tr>";
      out += "</table>";
    }
    if (s.recap)
      out +=
        "<article><b>Last innings · Match " +
        s.recap.round +
        " · " +
        (s.recap.innings === 1 ? "India" : "Australia") +
        "</b>" +
        s.recap.highlights.map((h) => "<p>" + esc(h) + "</p>").join("") +
        "</article>";
    html("tables", out);
  }
  return renderCard;
}
