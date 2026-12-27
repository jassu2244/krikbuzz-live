const $ = (id) => document.getElementById(id);
const all = (s) => [...document.querySelectorAll(s)];
const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const html = (id, v) => {
  if ($(id).innerHTML !== v) $(id).innerHTML = v;
};
const say = (id, v) => ($(id).textContent = v);
const visible = (id, v) => ($(id).hidden = !v);
const base = "/api/matches/demo";
let session = JSON.parse(localStorage.getItem("session") || "null");
let snapshot = JSON.parse(localStorage.getItem("snapshot") || "null");
let picks = [],
  online = false,
  ws,
  retry,
  lastSeen = 0,
  selected = "feed",
  social = "chat",
  signup = false;
const narrow = matchMedia("(max-width:840px)");
async function api(path, body) {
  const response = await fetch(
    path.startsWith("/") ? path : base + "/" + path,
    {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(session ? { Authorization: "Bearer " + session.token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
    },
  );
  const data = await response.json();
  if (response.status === 401 && session) setSession(null);
  if (!response.ok) throw Error(data.error || "Unable to connect. Try again.");
  return data;
}
function badge(b) {
  const v = b?.outcome;
  const style =
    { 4: "four", 6: "six", W: "wicket", Wd: "extra", Nb: "extra" }[v] ||
    (!v ? "blank" : "");
  return '<span class="ball ' + style + '">' + (v ?? "") + "</span>";
}
function empty(icon, title, body) {
  return (
    '<div class="empty"><img src="/icons/' +
    icon +
    '.svg" alt=""><b>' +
    title +
    "</b>" +
    body +
    "</div>"
  );
}
function renderScore() {
  const { match: s, balls } = snapshot;
  say(
    "askScore",
    s.team +
      " " +
      s.runs +
      "/" +
      s.wickets +
      " · " +
      s.overs +
      " overs · Match " +
      s.round,
  );
  html(
    "score",
    s.runs +
      "/" +
      s.wickets +
      "<div><strong>" +
      s.overs +
      "</strong>Overs</div><div><strong>" +
      s.runRate.toFixed(2) +
      "</strong>Run rate</div>",
  );
  say(
    "equation",
    s.result ||
      (s.target
        ? "Australia need " +
          (s.target - s.runs) +
          " from " +
          (120 - s.legalBalls) +
          " balls"
        : s.ended
          ? "India finish on " + s.runs
          : "India batting · 1st innings"),
  );
  const over = balls.filter(
    (b) => b.innings === s.innings && b.over === s.over,
  );
  html(
    "dots",
    over.map(badge).join("") +
      badge().repeat(6 - over.filter((b) => b.legal).length),
  );
  say("total", s.overRuns + (s.overRuns === 1 ? " run" : " runs"));
  const player = (i) => {
    const p = s.batters[i];
    return p
      ? '<div class="player"><span>' +
          p.name +
          (i === s.strike ? ' <em aria-label="On strike">*</em>' : "") +
          "</span><strong>" +
          p.runs +
          " <small>(" +
          p.balls +
          ")</small></strong></div>"
      : "";
  };
  html(
    "crease",
    s.ended ? "End of innings" : player(s.strike) + player(s.other),
  );
  renderPick();
  renderFeed();
  renderCard();
}
function renderFeed() {
  if (!snapshot) return;
  const filter = $("filter").value;
  let output = "",
    total = 0;
  for (const b of snapshot.balls) {
    total += b.runs;
    const show =
      filter === "all" ||
      (filter === "big" && [4, 6].includes(b.runs)) ||
      (filter === "out" && b.wicket);
    if (show)
      output =
        '<div class="event"><small>' +
        (b.over - 1) +
        "." +
        b.ball +
        "</small>" +
        badge(b) +
        "<div><b>" +
        b.bowler +
        " to " +
        b.batter +
        "</b><p>" +
        esc(b.commentary) +
        "</p></div></div>" +
        output;
    if (b.overEnd || b.ended) {
      if (filter === "all")
        output =
          '<div class="overEnd">' +
          (b.innings === 1 ? "IND" : "AUS") +
          " " +
          b.score.runs +
          "/" +
          b.score.wickets +
          " · " +
          (b.ended ? "Innings complete" : "End of over " + b.over) +
          " · " +
          total +
          " runs this over</div>" +
          output;
      total = 0;
    }
  }
  html(
    "events",
    output ||
      empty(
        "radio",
        "No matching balls yet",
        "Try another filter or follow the next delivery.",
      ),
  );
}
let pinned = null,
  inningsKey = "";
$("latest").onclick = () => {
  pinned = null;
  renderTempo();
};
function renderTempo() {
  const { match: s, balls } = snapshot;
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
  const { match: s, balls } = snapshot;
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
      const bowler = bowlers.get(b.bowler) || { balls: 0, runs: 0, wickets: 0 };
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
function renderPick() {
  const next = snapshot?.match.nextOver;
  const pick =
    next &&
    picks.find(
      (p) =>
        p.round === next.round &&
        p.innings === next.innings &&
        p.over_number === next.over,
    );
  const last = picks.find((p) => p.points !== null);
  html(
    "prompt",
    next
      ? "How many runs in <b>over " + next.over + "?</b>"
      : "Picks reopen next innings.",
  );
  for (const btn of all("[data-bucket]")) {
    btn.disabled = !online || !next || !!pick;
    btn.classList.toggle("selected", pick?.bucket === btn.dataset.bucket);
  }
  say(
    "pickState",
    pick
      ? "Locked in · " + pick.bucket + " runs"
      : last
        ? "Last pick · Over " +
          last.over_number +
          " · +" +
          last.points +
          " points"
        : "10 points for a hit · 3 for a near miss",
  );
}
async function refreshPicks() {
  if (!session) return;
  try {
    picks = (await api("predictions")).predictions;
    renderPick();
  } catch (e) {
    say("pickState", e.message);
  }
}
for (const btn of all("[data-bucket]"))
  btn.onclick = async () => {
    if (!session) return openAccount();
    const next = snapshot.match.nextOver;
    for (const b of all("[data-bucket]")) b.disabled = true;
    try {
      await api("predictions", { ...next, bucket: btn.dataset.bucket });
      await refreshPicks();
    } catch (e) {
      await refreshPicks();
      say("pickState", e.message);
    }
  };
function renderChat() {
  const list = $("messages");
  const bottom = list.scrollHeight - list.scrollTop - list.clientHeight < 50;
  html(
    "messages",
    snapshot.chat
      .map(
        (m) =>
          "<p><b>" +
          esc(m.name) +
          "</b><small>" +
          new Date(m.at).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }) +
          "</small><br>" +
          esc(m.text) +
          "</p>",
      )
      .join("") ||
      empty(
        "messages-square",
        "The stands are quiet",
        "Start the conversation with a match call.",
      ),
  );
  if (bottom) list.scrollTop = list.scrollHeight;
}
function renderRanks() {
  html(
    "rank",
    snapshot.leaderboard
      .map(
        (p, i) =>
          '<div class="standing"><small>' +
          (i + 1) +
          "</small><b>" +
          esc(p.name) +
          (p.id === session?.user.id ? " (you)" : "") +
          "</b><strong>" +
          p.points +
          " pts</strong></div>",
      )
      .join("") ||
      empty(
        "trophy",
        "No rankings yet",
        "Make a prediction to join the board after an over.",
      ),
  );
}
function tabs() {
  $(narrow.matches ? "mobileSocial" : "desktopSocial").append($("social"));
  const show = narrow.matches ? selected : social;
  visible("social", ["chat", "rank"].includes(show));
  for (const id of ["chat", "rank"]) visible(id, id === show);
  if (!narrow.matches && ["chat", "rank"].includes(selected)) selected = "feed";
  for (const id of ["feed", "card"]) visible(id, id === selected);
  for (const b of all("[data-tab]"))
    b.setAttribute("aria-pressed", b.dataset.tab === selected);
  for (const b of all("[data-social]"))
    b.setAttribute("aria-pressed", b.dataset.social === social);
  if (show === "chat") $("messages").scrollTop = $("messages").scrollHeight;
}
narrow.onchange = tabs;
for (const btn of all("[data-tab]"))
  btn.onclick = () => {
    selected = btn.dataset.tab;
    tabs();
  };
for (const btn of all("[data-social]"))
  btn.onclick = () => {
    social = btn.dataset.social;
    tabs();
  };
$("filter").onchange = renderFeed;
$("help").onclick = () => $("rules").showModal();
for (const close of all(".close"))
  close.onclick = () => close.closest("dialog").close();
function setSession(value) {
  if (session?.user.id !== value?.user.id) clearThread();
  session = value;
  localStorage.setItem("session", JSON.stringify(value));
  $("account").querySelector("span").textContent =
    session?.user.name || "Sign in";
  picks = [];
  if (snapshot) {
    renderPick();
    renderRanks();
  }
  if (session) refreshPicks();
}
function accountView() {
  visible("pushPanel", !!session);
  if (session) loadAlerts();
  say(
    "authTitle",
    session ? "Your account" : signup ? "Create account" : "Sign in",
  );
  say("authError", "");
  visible("credentials", !session);
  visible("logout", !!session);
  visible("switch", !session);
  const name = $("credentials").elements.namedItem("name");
  name.parentElement.hidden = !signup;
  name.required = signup;
  $("credentials").elements.password.autocomplete = signup
    ? "new-password"
    : "current-password";
  $("credentials").querySelector("button").textContent = signup
    ? "Create account"
    : "Sign in";
  say(
    "switch",
    signup ? "Already registered? Sign in" : "New here? Create an account",
  );
}
let alertPreference;
async function loadAlerts() {
  $("alerts").disabled = true;
  say("alertStatus", "");
  try {
    if (
      !("PushManager" in window) ||
      !("serviceWorker" in navigator) ||
      !("Notification" in window)
    )
      throw Error("This browser does not support notifications.");
    alertPreference = await api("alerts");
    say(
      "alerts",
      alertPreference.active ? "Turn alerts off" : "Enable wicket alerts",
    );
    $("alerts").disabled = false;
  } catch (error) {
    say("alertStatus", error.message);
  }
}
$("alerts").onclick = async () => {
  $("alerts").disabled = true;
  try {
    let subscription = null;
    if (!alertPreference.active) {
      if ((await Notification.requestPermission()) !== "granted")
        throw Error("Notifications are blocked by this browser.");
      const registration = await navigator.serviceWorker.ready;
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: alertPreference.publicKey,
      });
    }
    await api("alerts", { subscription });
    await loadAlerts();
    say(
      "alertStatus",
      subscription ? "Alerts enabled for this match." : "Alerts off.",
    );
  } catch (error) {
    say("alertStatus", error.message);
    $("alerts").disabled = false;
  }
};
function openAccount() {
  signup = false;
  accountView();
  $("auth").showModal();
}
$("account").onclick = openAccount;
$("switch").onclick = () => {
  signup = !signup;
  accountView();
};
$("credentials").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector("button");
  btn.disabled = true;
  try {
    setSession(
      await api(
        "/api/auth/" + (signup ? "signup" : "login"),
        Object.fromEntries(new FormData(form)),
      ),
    );
    form.reset();
    $("auth").close();
  } catch (error) {
    say("authError", error.message);
  } finally {
    btn.disabled = false;
  }
};
$("logout").onclick = async () => {
  try {
    await api("/api/auth/logout", {});
  } catch {}
  setSession(null);
  $("auth").close();
};
$("composer").onsubmit = async (e) => {
  e.preventDefault();
  if (!session) return openAccount();
  const input = e.target.querySelector("input");
  say("chatError", "");
  try {
    await api("chat", { text: input.value });
    input.value = "";
  } catch (err) {
    say("chatError", err.message);
  }
};
const question = $("question").querySelector("input");
const thread = $("answer");
function scrollThread() {
  thread.scrollTop = thread.scrollHeight;
}
function bubble(type, text, source = "") {
  const message = document.createElement("div");
  message.className = type;
  const author = document.createElement("small");
  author.textContent = type === "mine" ? "You" : "Krikbuzz";
  const content = document.createElement("p");
  content.textContent = text;
  message.append(author, content);
  if (source) {
    const stamp = document.createElement("small");
    stamp.textContent = source;
    message.append(stamp);
  }
  return message;
}
function clearThread() {
  thread.replaceChildren();
  visible("clearThread", false);
  $("questions").classList.remove("compactChips");
  say("speechStatus", "");
}
$("clearThread").onclick = () => {
  clearThread();
  question.focus();
};
$("askOpen").onclick = () => {
  $("ask").showModal();
  question.focus();
  scrollThread();
};
for (const btn of all("#questions button"))
  btn.onclick = () => {
    question.value = btn.textContent;
    $("question").requestSubmit();
  };
$("question").onsubmit = async (e) => {
  e.preventDefault();
  const text = question.value.trim();
  if (!text) return;
  const round = snapshot?.match.round;
  const pending = bubble("reply pending", "Reading the scorecard…");
  thread.append(bubble("mine", text), pending);
  question.value = "";
  question.focus();
  say("speechStatus", "");
  visible("clearThread", true);
  $("questions").classList.add("compactChips");
  scrollThread();
  try {
    const data = await api("ask", { question: text });
    pending.replaceWith(
      bubble(
        "reply",
        data.answer,
        "Match " + (data.round ?? round) + " · Through ball #" + data.seq,
      ),
    );
  } catch (error) {
    pending.replaceWith(
      bubble(
        "reply failed",
        "Couldn’t reach the match. Check your connection and try again.",
      ),
    );
  }
  scrollThread();
};
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
visible("voice", !!Speech);
$("voice").onclick = () => {
  const mic = new Speech();
  mic.lang = "en-IN";
  mic.onresult = (e) => {
    question.value = e.results[0][0].transcript;
    $("question").requestSubmit();
  };
  mic.onerror = () =>
    say("speechStatus", "Voice unavailable. Type your question instead.");
  say("speechStatus", "Listening…");
  mic.start();
};
function connection(ok, message = "") {
  online = ok;
  say("status", ok ? "LIVE" : navigator.onLine ? "Syncing" : "Offline");
  $("status").classList.toggle("live", ok);
  visible("notice", !!message);
  say("notice", message);
  renderPick();
}
function save() {
  try {
    localStorage.setItem(
      "snapshot",
      JSON.stringify({ ...snapshot, chat: [], leaderboard: [] }),
    );
  } catch {}
}
function retryLater() {
  clearTimeout(retry);
  connection(
    false,
    snapshot
      ? "Connection lost. Showing the last saved score while we reconnect."
      : "Waiting for the match server. Retrying…",
  );
  retry = setTimeout(connect, 2200);
}
let generation = 0;
async function connect() {
  const id = ++generation;
  clearTimeout(retry);
  ws?.close();
  try {
    if (!snapshot) {
      snapshot = await api("snapshot");
      renderScore();
      renderChat();
      renderRanks();
      save();
    }
    if (id !== generation) return;
    const socket = new WebSocket(
      "/ws?matchId=demo&since=" + snapshot.match.seq,
    );
    ws = socket;
    let caughtUp = false;
    let latest = snapshot.match.seq;
    const queued = [];
    socket.onmessage = async (event) => {
      if (id !== generation) return;
      lastSeen = Date.now();
      const data = JSON.parse(event.data);
      if (data.type === "ball") {
        if (data.seq <= latest) return;
        if (data.seq !== latest + 1) return socket.close();
        latest = data.seq;
        if (snapshot.balls.at(-1)?.round !== data.round) snapshot.balls = [];
        snapshot.balls.push(data);
      } else if (data.type === "state" || data.type === "sync") {
        if (data.match.seq < latest) {
          snapshot = null;
          return socket.close();
        }
        snapshot.match = data.match;
        if (data.type === "sync") {
          caughtUp = true;
          connection(true);
          refreshPicks();
          Promise.all([api("chat"), api("leaderboard")])
            .then(([c, l]) => {
              if (id !== generation) return;
              snapshot.chat = [
                ...new Map(
                  [...c.chat, ...queued].map((m) => [m.id, m]),
                ).values(),
              ].slice(-60);
              snapshot.leaderboard = l.leaderboard;
              renderChat();
              renderRanks();
            })
            .catch(() => {});
        }
        if (caughtUp) {
          renderScore();
          save();
        }
      } else if (data.type === "chat") {
        queued.push(data);
        if (queued.length > 60) queued.shift();
        snapshot.chat = [...snapshot.chat, data].slice(-60);
        renderChat();
      } else if (data.type === "leaderboard") {
        snapshot.leaderboard = data.leaderboard;
        renderRanks();
        refreshPicks();
      } else if (data.type === "commentary") {
        const ball = snapshot.balls.find((b) => b.seq === data.seq);
        if (ball) {
          ball.commentary = data.commentary;
          if (caughtUp) renderFeed();
        }
      } else if (data.type === "summary") {
        snapshot.match.recap = data.recap;
        renderCard();
      }
    };
    socket.onclose = () => {
      if (id === generation) retryLater();
    };
  } catch {
    if (id === generation) retryLater();
  }
}
addEventListener("online", connect);
addEventListener("offline", () => ws?.close());
setInterval(() => {
  if (online && Date.now() - lastSeen > 11000) ws?.close();
}, 4500);
tabs();
if (snapshot) {
  renderScore();
  renderChat();
  renderRanks();
}
setSession(session);
connect();
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
