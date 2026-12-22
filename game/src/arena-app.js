// BotArena app: five screens driven by the real duel engine —
// Arena (live duel), Replay (seed + log hash), Leaderboard (round-robin),
// Version comparison (X vs Y, same opponents/seeds) and Developer page
// (bot interface, JSON export/import of a duel log). No network, no build.

import {
  runDuel, runRoundRobin, compareBotVersions,
  exportDuelLogJson, importDuelLogJson, START_CAPACITY,
} from "./duel-engine.js";
import { allBots, botByName } from "./bots.js";

const params = new URLSearchParams(location.search);
const state = {
  screen: params.get("shot") || "arena",
  botA: params.get("a") || "Taktik v2",
  botB: params.get("b") || "Marge",
  seed: params.get("seed") || "20261222",
  step: Number(params.get("step") || 15), // 1..60 across both legs
  playing: false,
  timer: null,
  imported: null,
};
if (state.screen === "league") state.screen = "leaderboard";
if (state.screen === "compare") state.screen = "versions";

const $screen = document.getElementById("screen");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const bidText = (bid) => (bid === null ? "PASS" : String(bid));

function currentLog() {
  return state.imported || runDuel(state.seed, botByName(state.botA), botByName(state.botB));
}
function flatRows(log) {
  return [...log.legs[0], ...log.legs[1]];
}
function botOptions(selected) {
  return allBots().map((b) =>
    `<option ${b.name === selected ? "selected" : ""}>${esc(b.name)}</option>`).join("");
}
function duelControls(idPrefix) {
  return `<div class="bar">
    <label>Bot A</label><select id="${idPrefix}-a">${botOptions(state.botA)}</select>
    <label>Bot B</label><select id="${idPrefix}-b">${botOptions(state.botB)}</select>
    <label>Seed</label><input type="text" id="${idPrefix}-seed" value="${esc(state.seed)}" size="10">
    <button class="btn" id="${idPrefix}-load">Load duel</button>
    <span class="chip">same seed + same bots = same log, always</span>
  </div>`;
}
function wireDuelControls(idPrefix) {
  document.getElementById(idPrefix + "-load").onclick = () => {
    state.botA = document.getElementById(idPrefix + "-a").value;
    state.botB = document.getElementById(idPrefix + "-b").value;
    state.seed = document.getElementById(idPrefix + "-seed").value.trim() || "1";
    state.imported = null;
    state.step = 1;
    render();
  };
}
function stepControls(log, hideHash) {
  return `<button class="btn" id="step-back">◀ Step back</button>
    <button class="btn primary" id="play">${state.playing ? "❚❚ Pause" : "▶ Play"}</button>
    <button class="btn" id="step-fwd">Step forward ▶</button>
    <input type="range" id="scrub" min="1" max="60" value="${state.step}">
    <span class="chip">step <b>${state.step}/60</b></span>
    ${hideHash ? "" : `<span class="chip">seed <b>${esc(log.seed)}</b> · log hash <b>${log.hash}</b></span>`}`;
}
function wireStepControls() {
  const clamp = () => { state.step = Math.max(1, Math.min(60, state.step)); };
  document.getElementById("step-back").onclick = () => { stopPlay(); state.step--; clamp(); render(); };
  document.getElementById("step-fwd").onclick = () => { stopPlay(); state.step++; clamp(); render(); };
  document.getElementById("scrub").oninput = (e) => { stopPlay(); state.step = Number(e.target.value); render(); };
  document.getElementById("play").onclick = () => {
    if (state.playing) { stopPlay(); render(); return; }
    if (state.step >= 60) state.step = 1;
    state.playing = true;
    state.timer = setInterval(() => {
      state.step++;
      if (state.step >= 60) { state.step = 60; stopPlay(); }
      render();
    }, 650);
    render();
  };
}
function stopPlay() {
  state.playing = false;
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

function botCard(row, seat) {
  const name = row.seats[seat];
  const bot = botByName(name);
  const won = row.winnerSeat === seat;
  const cap = row.capacityAfter[seat];
  return `<div class="card ${won ? (seat === 0 ? "winA" : "winB") : ""}">
    <div class="seat ${seat === 0 ? "seatA" : "seatB"}">Seat ${seat + 1}${seat === 0 ? " · tie priority" : ""}</div>
    <div class="botname">${esc(name)}</div>
    <div class="blurb">${esc(bot.blurb)}</div>
    <div class="bidrow"><span class="bidlabel">SEALED BID</span>
      <span class="bid ${row.bids[seat] === null ? "pass" : ""}">${bidText(row.bids[seat])}</span>
      ${won ? `<span class="earn">wins · +${row.earned} pts</span>` : ""}</div>
    <div class="capbar"><div class="capfill" style="width:${(cap / START_CAPACITY) * 100}%"></div></div>
    <div class="captext">Capacity left: ${cap} / ${START_CAPACITY} units
      &nbsp;·&nbsp; <span class="scoretext">Score: <b>${row.scoreAfter[seat]} pts</b></span></div>
  </div>`;
}

function orderCard(row, log) {
  const boxes = "▦".repeat(row.size) + "▢".repeat(5 - row.size);
  return `<div class="card">
    <div class="ordertitle">Leg ${row.leg} of 2 · seats ${row.leg === 1 ? "as picked" : "swapped"} · order ${row.index} of 30</div>
    <div class="orderbig">Delivery order #${row.index}</div>
    <div class="sizeboxes">${boxes}</div>
    <div class="orderfacts">
      <div><b>${row.size}</b><span>units</span></div>
      <div><b>${row.ceiling}</b><span>ceiling</span></div>
      <div><b>${row.cost}</b><span>cost 3/unit</span></div>
      <div><b>${row.ceiling - row.cost}</b><span>margin</span></div>
    </div>
    <div class="winner ${row.winner ? "" : "none"}">${row.winner
      ? "🏆 " + esc(row.winner) + " wins the order"
      : "No winner — order unfilled"}</div>
    <div class="reason">Why: ${esc(row.reason)}. Valid = whole number, &gt; cost ${row.cost},
      ≤ ceiling ${row.ceiling}, capacity enough. Higher total after both legs wins.</div>
  </div>`;
}

function recentStrip(log) {
  const rows = flatRows(log);
  const from = Math.max(0, Math.min(state.step - 6, 50));
  return `<div class="strip">${rows.slice(from, from + 10).map((r, i) => {
    const n = from + i + 1;
    const w = r.winnerSeat === 0 ? `<span class="wA">${esc(r.seats[0].split(" ")[0])}</span>`
      : r.winnerSeat === 1 ? `<span class="wB">${esc(r.seats[1].split(" ")[0])}</span>` : "—";
    return `<div class="mini ${n === state.step ? "cur" : ""}">
      <b>L${r.leg} #${r.index} · s${r.size} c${r.ceiling}</b>
      ${bidText(r.bids[0])} vs ${bidText(r.bids[1])} · ${w}${r.winner ? " +" + r.earned : ""}</div>`;
  }).join("")}</div>`;
}

/** Screen 1: Arena / live duel — pick bots + seed, play order by order. */
export function renderArena() {
  const log = currentLog();
  const row = flatRows(log)[state.step - 1];
  $screen.innerHTML = duelControls("arena").replace("</div>",
      `<span style="flex-basis:100%;height:0"></span>${stepControls(log)}</div>`) + `
     <div class="grid3">${botCard(row, 0)}${orderCard(row, log)}${botCard(row, 1)}</div>
     ${recentStrip(log)}
     <div class="rules"><b>Rules:</b> 30 orders × 2 legs, seats swapped · <b>24 capacity</b>/leg ·
       cost <b>3/unit</b> · <b>lowest valid bid wins</b> · tie → <b>Seat 1 priority</b> ·
       winner earns <b>bid − cost</b> · higher total wins.</div>`;
  wireDuelControls("arena");
  wireStepControls();
}

/** Screen 2: Replay — reopen a finished duel from its seed, step every order. */
export function renderReplay() {
  const log = currentLog();
  const rows = flatRows(log);
  const row = rows[state.step - 1];
  const from = Math.max(0, Math.min(state.step - 4, 53));
  const table = rows.slice(from, from + 5).map((r, i) => {
    const n = from + i + 1;
    return `<tr class="${n === state.step ? "cur" : ""}">
      <td>L${r.leg} #${r.index}</td><td>${r.size}</td><td>${r.ceiling}</td><td>${r.cost}</td>
      <td>${bidText(r.bids[0])}</td><td>${bidText(r.bids[1])}</td>
      <td>${r.winner ? esc(r.winner) + " +" + r.earned : "nobody"}</td>
      <td>${r.capacityAfter[0]} / ${r.capacityAfter[1]}</td>
      <td>${r.scoreAfter[0]} – ${r.scoreAfter[1]}</td></tr>`;
  }).join("");
  $screen.innerHTML = `
    <div class="giant"><span class="k">SEED</span><span class="v">${esc(log.seed)}</span>
      <span class="k">LOG HASH</span><span class="v">${log.hash}</span></div>
    <div class="bar"><label>Bot A</label><select id="replay-a">${botOptions(state.botA)}</select>
      <label>Bot B</label><select id="replay-b">${botOptions(state.botB)}</select>
      <label>Seed</label><input type="text" id="replay-seed" value="${esc(state.seed)}" size="10">
      <button class="btn" id="replay-load">Open replay</button>
      <span class="chip">final: <b>${esc(log.result)}</b></span>
      <span style="flex-basis:100%;height:0"></span>${stepControls(log, true)}</div>
    <div class="cols cols2">
      <div class="card"><h2>Order L${row.leg} #${row.index} — why it ended this way</h2>
        <p class="note" style="font-size:15.5px;color:var(--ink)">
          ${esc(row.seats[0])} bid <b>${bidText(row.bids[0])}</b> (${esc(row.bidNotes[0])}),
          ${esc(row.seats[1])} bid <b>${bidText(row.bids[1])}</b> (${esc(row.bidNotes[1])})
          on a size-${row.size} order, ceiling ${row.ceiling}, cost ${row.cost}.<br>
          <b>${row.winner ? esc(row.winner) + " won and earned +" + row.earned + " pts" : "Nobody won it"}</b>
          — ${esc(row.reason)}.</p>
        <p class="note" style="margin-top:6px">Capacity after: ${esc(row.seats[0])} ${row.capacityAfter[0]},
          ${esc(row.seats[1])} ${row.capacityAfter[1]} · score after: ${row.scoreAfter[0]} – ${row.scoreAfter[1]}.
          Leg 2 replays the same 30 orders with seats swapped, so each bot holds Seat 1 tie priority once.
          Re-running seed ${esc(log.seed)} with these bots reproduces hash ${log.hash} exactly.</p></div>
      <div class="card"><h2>Duel log <span class="sub">(both legs, 60 orders)</span></h2>
        <table><tr><th>Order</th><th>Size</th><th>Ceil</th><th>Cost</th>
          <th>${esc(row.seats[0].split(" ")[0])}</th><th>${esc(row.seats[1].split(" ")[0])}</th>
          <th>Winner</th><th>Cap L/R</th><th>Score</th></tr>${table}</table></div>
    </div>`;
  wireDuelControls("replay");
  wireStepControls();
}

const LEAGUE_SEEDS = ["11", "42", "137", "2026", "555", "9001", "31337", "20261222"];

/** Screen 3: Leaderboard — round-robin of all built-in bots. */
export function renderLeaderboard() {
  const bots = allBots();
  const { rows, matrix } = runRoundRobin(bots, LEAGUE_SEEDS);
  const duels = (bots.length * (bots.length - 1) / 2) * LEAGUE_SEEDS.length * 2;
  const body = rows.map((r, i) => `<tr class="${i === 0 ? "top" : ""}">
    <td>${i + 1}. <b>${esc(r.name)}</b></td><td>${r.played}</td><td>${r.won}</td>
    <td>${r.drawn}</td><td>${r.lost}</td><td><b>${r.points}</b></td>
    <td>${r.avgScore.toFixed(1)}</td></tr>`).join("");
  const pairs = Object.entries(matrix).slice(0, 8).map(([k, v]) =>
    `<tr><td>${esc(k)}</td><td>${v.a} – ${v.draws} – ${v.b}</td></tr>`).join("");
  $screen.innerHTML = `<div class="cols cols2">
    <div class="card"><h2>🏆 Round-robin leaderboard
      <span class="sub">${bots.length} bots · every pair, both seat orders · ${LEAGUE_SEEDS.length} seeds · ${duels} duels</span></h2>
      <table><tr><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th>
        <th>League pts (3/1/0)</th><th>Avg score</th></tr>${body}</table>
      <p class="note" style="margin-top:6px">Each duel is the full 30 orders × 2 legs (seats swapped).
        Capacity is the scarce resource — 24 units against ~90 units of demand — so selective
        bots that price for margin and preserve capacity top the table, while Sprint's volume game burns out.</p></div>
    <div class="card"><h2>Head-to-head <span class="sub">(W – D – L, first-named bot)</span></h2>
      <table><tr><th>Pairing</th><th>Record</th></tr>${pairs}</table>
      <p class="note" style="margin-top:6px">Seeds: ${LEAGUE_SEEDS.join(", ")}. The league is recomputed
        live by the engine on this screen — same seeds, same table, every load.</p></div>
  </div>`;
}

/** Screen 4: Version comparison — X vs Y, same three opponents, same seeds. */
export function renderVersionComparison() {
  const botX = botByName("Taktik v1");
  const botY = botByName("Taktik v2");
  const opponents = [botByName("Sprint"), botByName("Marge"), botByName("Zufall-fix")];
  const seeds = ["20261222", "7", "42", "99", "1234"];
  const cmp = compareBotVersions(botX, botY, opponents, seeds);
  const totalDiff = cmp.perOpponent.reduce((s, o) => s + o.diff, 0);
  const body = cmp.perOpponent.map((o) => `<tr>
    <td>vs <b>${esc(o.opponent)}</b></td><td>${o.xScore}</td><td>${o.yScore}</td>
    <td class="${o.diff >= 0 ? "pos" : "neg"}">${o.diff >= 0 ? "+" : ""}${o.diff}</td>
    <td>${o.xWins} / ${seeds.length}</td><td>${o.yWins} / ${seeds.length}</td></tr>`).join("");
  const changed = cmp.changedOrders.slice(0, 4).map((c) => `<tr>
    <td>L${c.leg} #${c.index}</td><td>${c.size}</td><td>${c.ceiling}</td>
    <td>${bidText(c.xBid)} → ${esc(c.xOutcome)}</td>
    <td>${bidText(c.yBid)} → ${esc(c.yOutcome)}</td></tr>`).join("");
  $screen.innerHTML = `<div class="cols colsEq">
    <div class="card"><h2>Version comparison: ${esc(botX.name)} (X) vs ${esc(botY.name)} (Y)
      <span class="sub">same 3 opponents · same ${seeds.length} seeds (${seeds.join(", ")})</span></h2>
      <table><tr><th>Opponent</th><th>X total</th><th>Y total</th><th>Y − X</th>
        <th>X duel wins</th><th>Y duel wins</th></tr>${body}</table>
      <p class="note" style="margin-top:6px">Overall Y − X:
        <span class="diffbig ${totalDiff >= 0 ? "pos" : "neg"}">${totalDiff >= 0 ? "+" : ""}${totalDiff} pts</span>
        across ${opponents.length * seeds.length} duels per version. v2 tracks the rival's remaining
        capacity from public history, passes fat low-margin orders, and harvests at the ceiling
        once the rival is empty — v1 bids on almost everything and runs dry.</p></div>
    <div class="card"><h2>Orders where the result changed
      <span class="sub">vs ${esc(cmp.detailOpponent)}, seed ${esc(cmp.detailSeed)} · ${cmp.changedOrders.length} changed</span></h2>
      <table><tr><th>Order</th><th>Size</th><th>Ceil</th><th>X bid → outcome</th>
        <th>Y bid → outcome</th></tr>${changed}</table>
      ${developerStrip()}
    </div>
  </div>`;
}

/** Compact developer panel, also shown inside the comparison screenshot. */
export function developerStrip() {
  return `<h2 style="margin-top:10px">Developer: add your own bot</h2>
    <pre>registerBot({ name: "MyBot", blurb: "…",
  bid(state) { // state.order {size, ceiling, cost},
               // state.ownCapacity, ordersLeft, history
    return state.order.cost + 2; // int, or null to pass
  } });</pre>
    <div style="display:flex;gap:8px;margin-top:7px">
      <button class="btn" id="dev-export">⬇ Export duel log JSON</button>
      <button class="btn" id="dev-import">⬆ Import duel log JSON</button>
      <span class="chip" id="dev-msg">seed ${esc(state.seed)} · hash ${currentLog().hash}</span>
    </div>
    <textarea id="dev-json" placeholder="Export fills this box; paste a duel log here and Import to verify its hash and replay it."></textarea>`;
}

function wireDeveloper() {
  const msg = document.getElementById("dev-msg");
  const box = document.getElementById("dev-json");
  if (!msg || !box) return;
  document.getElementById("dev-export").onclick = () => {
    const log = currentLog();
    box.value = exportDuelLogJson(log);
    msg.textContent = "exported seed " + log.seed + " · hash " + log.hash;
  };
  document.getElementById("dev-import").onclick = () => {
    try {
      const log = importDuelLogJson(box.value);
      state.imported = log;
      state.botA = log.bots[0]; state.botB = log.bots[1]; state.seed = log.seed;
      state.step = 1;
      msg.textContent = "import verified ✓ hash " + log.hash + " — open Replay to step it";
    } catch (err) {
      msg.textContent = "import failed: " + err.message;
    }
  };
}

/** Screen 5: Developer page — bot interface + JSON export/import. */
export function renderDeveloperPage() {
  $screen.innerHTML = `<div class="cols colsEq">
    <div class="card"><h2>Bot interface</h2>
      <p class="note">A bot is a JavaScript object with a <b>bid(state)</b> function. It sees only
        what the rules allow: the order, its own remaining capacity, orders left, its seat and the
        public history of the leg. It returns a whole-number bid or <b>null</b> to pass.
        A bid counts only if <b>cost &lt; bid ≤ ceiling</b> and capacity suffices.</p>
      <pre style="margin-top:8px">import { registerBot } from "./src/bots.js";

registerBot({
  name: "MyBot",
  blurb: "one line on the strategy",
  bid(state) {
    const { size, ceiling, cost } = state.order;
    if (state.ownCapacity &lt; size) return null;
    if (ceiling - cost &lt; 4) return null;  // pass thin orders
    return cost + 2;                       // sealed bid
  },
});</pre>
      <p class="note" style="margin-top:8px">Registered bots appear in the Arena pickers, the
        round-robin leaderboard and version comparisons automatically. Keep bots deterministic:
        derive any randomness from <b>state.seed</b> (see Zufall-fix in bots.js) so replays match.</p></div>
    <div class="card"><h2>Duel log export / import</h2>
      <p class="note">Export the current duel (${esc(state.botA)} vs ${esc(state.botB)},
        seed ${esc(state.seed)}) as JSON, or paste a log to import it. Import recomputes the
        log hash and refuses a tampered file; a verified log replays on the Replay screen.</p>
      ${developerStrip()}
    </div>
  </div>`;
  wireDeveloper();
}

const SCREENS = [
  ["arena", "Arena", renderArena],
  ["replay", "Replay", renderReplay],
  ["leaderboard", "Leaderboard", renderLeaderboard],
  ["versions", "Compare versions", renderVersionComparison],
  ["developer", "Developer", renderDeveloperPage],
];

function render() {
  document.getElementById("tabs").innerHTML = SCREENS.map(([key, label]) =>
    `<button data-screen="${key}" class="${state.screen === key ? "on" : ""}">${label}</button>`).join("");
  for (const btn of document.querySelectorAll("#tabs button")) {
    btn.onclick = () => { stopPlay(); state.screen = btn.dataset.screen; render(); };
  }
  const found = SCREENS.find(([key]) => key === state.screen) || SCREENS[0];
  found[2]();
  if (state.screen === "versions") wireDeveloper();
}

render();
