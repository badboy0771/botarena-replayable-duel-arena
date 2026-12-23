// BotArena app — five screens, all driven live by the real duel engine
// (nothing is canned or precomputed):
//   Arena        watch a duel order by order, play/step/scrub
//   Replay       reopen a finished duel from seed + log hash
//   Leaderboard  round-robin league over every registered bot
//   Compare      bot version X vs Y, same opponents, same seeds
//   Developer    bot interface docs + duel-log JSON export/import
// Plain ES modules, no build step, no network: open game/index.html
// from disk or any static host and it runs.

import {
  runDuel, runRoundRobin, compareBotVersions,
  exportDuelLogJson, importDuelLogJson, START_CAPACITY,
} from "./duel-engine.js";
import { allBots, botByName } from "./bots.js";

// URL parameters double as deep links (and as the screenshot recipe):
// ?shot=arena|replay|leaderboard|versions|developer&a=..&b=..&seed=..&step=..
const urlParams = new URLSearchParams(location.search);
const view = {
  screen: urlParams.get("shot") || "arena",
  botA: urlParams.get("a") || "Taktik v2",
  botB: urlParams.get("b") || "Marge",
  seed: urlParams.get("seed") || "20261222",
  step: Number(urlParams.get("step") || 15), // 1..60 across both legs
  playing: false,
  playTimer: null,
  importedLog: null, // set by Developer import; overrides the live duel
};
// Friendly aliases for hand-typed links.
if (view.screen === "league") view.screen = "leaderboard";
if (view.screen === "compare") view.screen = "versions";

const screenEl = document.getElementById("screen");
// Escape anything interpolated into HTML (bot names, seeds, reasons).
const esc = (value) => String(value).replace(/[&<>"]/g, (ch) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
const bidLabel = (bid) => (bid === null ? "PASS" : String(bid));

/** The duel on show: an imported log if present, else run it live. */
function currentLog() {
  return view.importedLog
    || runDuel(view.seed, botByName(view.botA), botByName(view.botB));
}
/** Both legs as one 60-row timeline (step 1..60 indexes into this). */
function timelineRows(log) {
  return [...log.legs[0], ...log.legs[1]];
}
function botPickerOptions(selectedName) {
  return allBots().map((bot) =>
    `<option ${bot.name === selectedName ? "selected" : ""}>${esc(bot.name)}</option>`).join("");
}
/** Bot A / Bot B / seed picker bar, shared by Arena and Replay. */
function duelPickerBar(idPrefix) {
  return `<div class="bar">
    <label>Bot A</label><select id="${idPrefix}-a">${botPickerOptions(view.botA)}</select>
    <label>Bot B</label><select id="${idPrefix}-b">${botPickerOptions(view.botB)}</select>
    <label>Seed</label><input type="text" id="${idPrefix}-seed" value="${esc(view.seed)}" size="10">
    <button class="btn" id="${idPrefix}-load">Load duel</button>
    <span class="chip">same seed + same bots = same log, always</span>
  </div>`;
}
function wireDuelPicker(idPrefix) {
  document.getElementById(idPrefix + "-load").onclick = () => {
    view.botA = document.getElementById(idPrefix + "-a").value;
    view.botB = document.getElementById(idPrefix + "-b").value;
    view.seed = document.getElementById(idPrefix + "-seed").value.trim() || "1";
    view.importedLog = null; // a fresh pick replaces any imported log
    view.step = 1;
    render();
  };
}
/** Step back / play-pause / step forward / scrub bar for a 60-step duel. */
function playbackBar(log, hideHashChip) {
  return `<button class="btn" id="step-back">◀ Step back</button>
    <button class="btn primary" id="play">${view.playing ? "❚❚ Pause" : "▶ Play"}</button>
    <button class="btn" id="step-fwd">Step forward ▶</button>
    <input type="range" id="scrub" min="1" max="60" value="${view.step}">
    <span class="chip">step <b>${view.step}/60</b></span>
    ${hideHashChip ? "" : `<span class="chip">seed <b>${esc(log.seed)}</b> · log hash <b>${log.hash}</b></span>`}`;
}
function wirePlayback() {
  const clampStep = () => { view.step = Math.max(1, Math.min(60, view.step)); };
  document.getElementById("step-back").onclick = () => {
    stopPlayback(); view.step--; clampStep(); render();
  };
  document.getElementById("step-fwd").onclick = () => {
    stopPlayback(); view.step++; clampStep(); render();
  };
  document.getElementById("scrub").oninput = (event) => {
    stopPlayback(); view.step = Number(event.target.value); render();
  };
  document.getElementById("play").onclick = () => {
    if (view.playing) { stopPlayback(); render(); return; }
    if (view.step >= 60) view.step = 1; // replay from the top
    view.playing = true;
    view.playTimer = setInterval(() => {
      view.step++;
      if (view.step >= 60) { view.step = 60; stopPlayback(); }
      render();
    }, 650);
    render();
  };
}
function stopPlayback() {
  view.playing = false;
  if (view.playTimer) clearInterval(view.playTimer);
  view.playTimer = null;
}

/** One bot's panel for the current order: bid, capacity bar, score. */
function seatPanel(row, seat) {
  const botName = row.seats[seat];
  const bot = botByName(botName);
  const wonOrder = row.winnerSeat === seat;
  const capacityNow = row.capacityAfter[seat];
  const winClass = wonOrder ? (seat === 0 ? "winA" : "winB") : "";
  return `<div class="card ${winClass}">
    <div class="seat ${seat === 0 ? "seatA" : "seatB"}">Seat ${seat + 1}${seat === 0 ? " · tie priority" : ""}</div>
    <div class="botname">${esc(botName)}</div>
    <div class="blurb">${esc(bot.blurb)}</div>
    <div class="bidrow"><span class="bidlabel">SEALED BID</span>
      <span class="bid ${row.bids[seat] === null ? "pass" : ""}">${bidLabel(row.bids[seat])}</span>
      ${wonOrder ? `<span class="earn">wins · +${row.earned} pts</span>` : ""}</div>
    <div class="capbar"><div class="capfill" style="width:${(capacityNow / START_CAPACITY) * 100}%"></div></div>
    <div class="captext">Capacity left: ${capacityNow} / ${START_CAPACITY} units
      &nbsp;·&nbsp; <span class="scoretext">Score: <b>${row.scoreAfter[seat]} pts</b></span></div>
  </div>`;
}

/** Centre panel: the order itself, who won it, and the exact reason. */
function orderPanel(row) {
  const sizeGlyphs = "▦".repeat(row.size) + "▢".repeat(5 - row.size);
  return `<div class="card">
    <div class="ordertitle">Leg ${row.leg} of 2 · seats ${row.leg === 1 ? "as picked" : "swapped"} · order ${row.index} of 30</div>
    <div class="orderbig">Delivery order #${row.index}</div>
    <div class="sizeboxes">${sizeGlyphs}</div>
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

/** Ten-order mini strip around the current step, for context. */
function timelineStrip(log) {
  const rows = timelineRows(log);
  const windowStart = Math.max(0, Math.min(view.step - 6, 50));
  return `<div class="strip">${rows.slice(windowStart, windowStart + 10).map((row, offset) => {
    const stepNumber = windowStart + offset + 1;
    const winnerTag = row.winnerSeat === 0
      ? `<span class="wA">${esc(row.seats[0].split(" ")[0])}</span>`
      : row.winnerSeat === 1
        ? `<span class="wB">${esc(row.seats[1].split(" ")[0])}</span>`
        : "—";
    return `<div class="mini ${stepNumber === view.step ? "cur" : ""}">
      <b>L${row.leg} #${row.index} · s${row.size} c${row.ceiling}</b>
      ${bidLabel(row.bids[0])} vs ${bidLabel(row.bids[1])} · ${winnerTag}${row.winner ? " +" + row.earned : ""}</div>`;
  }).join("")}</div>`;
}

/** Screen 1: Arena / live duel — pick bots + seed, play order by order. */
export function renderArena() {
  const log = currentLog();
  const currentRow = timelineRows(log)[view.step - 1];
  // The picker bar and playback bar share one visual bar: splice the
  // playback controls in before the picker bar's closing tag.
  screenEl.innerHTML = duelPickerBar("arena").replace("</div>",
      `<span style="flex-basis:100%;height:0"></span>${playbackBar(log)}</div>`) + `
     <div class="grid3">${seatPanel(currentRow, 0)}${orderPanel(currentRow)}${seatPanel(currentRow, 1)}</div>
     ${timelineStrip(log)}
     <div class="rules"><b>Rules:</b> 30 orders × 2 legs, seats swapped · <b>24 capacity</b>/leg ·
       cost <b>3/unit</b> · <b>lowest valid bid wins</b> · tie → <b>Seat 1 priority</b> ·
       winner earns <b>bid − cost</b> · higher total wins.</div>`;
  wireDuelPicker("arena");
  wirePlayback();
}

/**
 * Screen 2: Replay — reopen a finished duel from its seed, step every
 * order, and read why each one ended the way it did. Seed + log hash
 * are set in large type: together they are the duel's identity, and
 * re-running them must reproduce the hash exactly.
 */
export function renderReplay() {
  const log = currentLog();
  const rows = timelineRows(log);
  const currentRow = rows[view.step - 1];
  const tableStart = Math.max(0, Math.min(view.step - 4, 53));
  const logTableRows = rows.slice(tableStart, tableStart + 5).map((row, offset) => {
    const stepNumber = tableStart + offset + 1;
    return `<tr class="${stepNumber === view.step ? "cur" : ""}">
      <td>L${row.leg} #${row.index}</td><td>${row.size}</td><td>${row.ceiling}</td><td>${row.cost}</td>
      <td>${bidLabel(row.bids[0])}</td><td>${bidLabel(row.bids[1])}</td>
      <td>${row.winner ? esc(row.winner) + " +" + row.earned : "nobody"}</td>
      <td>${row.capacityAfter[0]} / ${row.capacityAfter[1]}</td>
      <td>${row.scoreAfter[0]} – ${row.scoreAfter[1]}</td></tr>`;
  }).join("");
  screenEl.innerHTML = `
    <div class="giant"><span class="k">SEED</span><span class="v">${esc(log.seed)}</span>
      <span class="k">LOG HASH</span><span class="v">${log.hash}</span></div>
    <div class="bar"><label>Bot A</label><select id="replay-a">${botPickerOptions(view.botA)}</select>
      <label>Bot B</label><select id="replay-b">${botPickerOptions(view.botB)}</select>
      <label>Seed</label><input type="text" id="replay-seed" value="${esc(view.seed)}" size="10">
      <button class="btn" id="replay-load">Open replay</button>
      <span class="chip">final: <b>${esc(log.result)}</b></span>
      <span style="flex-basis:100%;height:0"></span>${playbackBar(log, true)}</div>
    <div class="cols cols2">
      <div class="card"><h2>Order L${currentRow.leg} #${currentRow.index} — why it ended this way</h2>
        <p class="note" style="font-size:15.5px;color:var(--ink)">
          ${esc(currentRow.seats[0])} bid <b>${bidLabel(currentRow.bids[0])}</b> (${esc(currentRow.bidNotes[0])}),
          ${esc(currentRow.seats[1])} bid <b>${bidLabel(currentRow.bids[1])}</b> (${esc(currentRow.bidNotes[1])})
          on a size-${currentRow.size} order, ceiling ${currentRow.ceiling}, cost ${currentRow.cost}.<br>
          <b>${currentRow.winner ? esc(currentRow.winner) + " won and earned +" + currentRow.earned + " pts" : "Nobody won it"}</b>
          — ${esc(currentRow.reason)}.</p>
        <p class="note" style="margin-top:6px">Capacity after: ${esc(currentRow.seats[0])} ${currentRow.capacityAfter[0]},
          ${esc(currentRow.seats[1])} ${currentRow.capacityAfter[1]} · score after: ${currentRow.scoreAfter[0]} – ${currentRow.scoreAfter[1]}.
          Leg 2 replays the same 30 orders with seats swapped, so each bot holds Seat 1 tie priority once.
          Re-running seed ${esc(log.seed)} with these bots reproduces hash ${log.hash} exactly.</p></div>
      <div class="card"><h2>Duel log <span class="sub">(both legs, 60 orders)</span></h2>
        <table><tr><th>Order</th><th>Size</th><th>Ceil</th><th>Cost</th>
          <th>${esc(currentRow.seats[0].split(" ")[0])}</th><th>${esc(currentRow.seats[1].split(" ")[0])}</th>
          <th>Winner</th><th>Cap L/R</th><th>Score</th></tr>${logTableRows}</table></div>
    </div>`;
  wireDuelPicker("replay");
  wirePlayback();
}

// Fixed league seeds: the leaderboard is a benchmark, so its inputs are
// pinned and printed on screen — anyone can recompute the same table.
const LEAGUE_SEEDS = ["11", "42", "137", "2026", "555", "9001", "31337", "20261222"];

/** Screen 3: Leaderboard — round-robin of all registered bots. */
export function renderLeaderboard() {
  const roster = allBots();
  const { rows: standings, matrix: headToHead } =
    runRoundRobin(roster, LEAGUE_SEEDS);
  const duelCount =
    (roster.length * (roster.length - 1) / 2) * LEAGUE_SEEDS.length * 2;
  const standingsBody = standings.map((entry, place) => `<tr class="${place === 0 ? "top" : ""}">
    <td>${place + 1}. <b>${esc(entry.name)}</b></td><td>${entry.played}</td><td>${entry.won}</td>
    <td>${entry.drawn}</td><td>${entry.lost}</td><td><b>${entry.points}</b></td>
    <td>${entry.avgScore.toFixed(1)}</td></tr>`).join("");
  const pairingRows = Object.entries(headToHead).slice(0, 8).map(([pairing, record]) =>
    `<tr><td>${esc(pairing)}</td><td>${record.a} – ${record.draws} – ${record.b}</td></tr>`).join("");
  screenEl.innerHTML = `<div class="cols cols2">
    <div class="card"><h2>🏆 Round-robin leaderboard
      <span class="sub">${roster.length} bots · every pair, both seat orders · ${LEAGUE_SEEDS.length} seeds · ${duelCount} duels</span></h2>
      <table><tr><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th>
        <th>League pts (3/1/0)</th><th>Avg score</th></tr>${standingsBody}</table>
      <p class="note" style="margin-top:6px">Each duel is the full 30 orders × 2 legs (seats swapped).
        Capacity is the scarce resource — 24 units against ~90 units of demand — so selective
        bots that price for margin and preserve capacity top the table, while Sprint's volume game burns out.</p></div>
    <div class="card"><h2>Head-to-head <span class="sub">(W – D – L, first-named bot)</span></h2>
      <table><tr><th>Pairing</th><th>Record</th></tr>${pairingRows}</table>
      <p class="note" style="margin-top:6px">Seeds: ${LEAGUE_SEEDS.join(", ")}. The league is recomputed
        live by the engine on this screen — same seeds, same table, every load.</p></div>
  </div>`;
}

/**
 * Screen 4: Version comparison — X vs Y against the same three
 * opponents on the same seeds, so the score difference is attributable
 * to the bot change alone. The changed-orders table shows where the
 * new version actually wins or loses points, order by order.
 */
export function renderVersionComparison() {
  const versionX = botByName("Taktik v1");
  const versionY = botByName("Taktik v2");
  const sharedOpponents =
    [botByName("Sprint"), botByName("Marge"), botByName("Zufall-fix")];
  const sharedSeeds = ["20261222", "7", "42", "99", "1234"];
  const comparison =
    compareBotVersions(versionX, versionY, sharedOpponents, sharedSeeds);
  const overallDiff =
    comparison.perOpponent.reduce((sum, entry) => sum + entry.diff, 0);
  const signed = (value) => (value >= 0 ? "+" : "") + value;
  const opponentRows = comparison.perOpponent.map((entry) => `<tr>
    <td>vs <b>${esc(entry.opponent)}</b></td><td>${entry.xScore}</td><td>${entry.yScore}</td>
    <td class="${entry.diff >= 0 ? "pos" : "neg"}">${signed(entry.diff)}</td>
    <td>${entry.xWins} / ${sharedSeeds.length}</td><td>${entry.yWins} / ${sharedSeeds.length}</td></tr>`).join("");
  const changedRows = comparison.changedOrders.slice(0, 4).map((change) => `<tr>
    <td>L${change.leg} #${change.index}</td><td>${change.size}</td><td>${change.ceiling}</td>
    <td>${bidLabel(change.xBid)} → ${esc(change.xOutcome)}</td>
    <td>${bidLabel(change.yBid)} → ${esc(change.yOutcome)}</td></tr>`).join("");
  screenEl.innerHTML = `<div class="cols colsEq">
    <div class="card"><h2>Version comparison: ${esc(versionX.name)} (X) vs ${esc(versionY.name)} (Y)
      <span class="sub">same 3 opponents · same ${sharedSeeds.length} seeds (${sharedSeeds.join(", ")})</span></h2>
      <table><tr><th>Opponent</th><th>X total</th><th>Y total</th><th>Y − X</th>
        <th>X duel wins</th><th>Y duel wins</th></tr>${opponentRows}</table>
      <p class="note" style="margin-top:6px">Overall Y − X:
        <span class="diffbig ${overallDiff >= 0 ? "pos" : "neg"}">${signed(overallDiff)} pts</span>
        across ${sharedOpponents.length * sharedSeeds.length} duels per version. v2 tracks the rival's remaining
        capacity from public history, passes fat low-margin orders, and harvests at the ceiling
        once the rival is empty — v1 bids on almost everything and runs dry.</p></div>
    <div class="card"><h2>Orders where the result changed
      <span class="sub">vs ${esc(comparison.detailOpponent)}, seed ${esc(comparison.detailSeed)} · ${comparison.changedOrders.length} changed</span></h2>
      <table><tr><th>Order</th><th>Size</th><th>Ceil</th><th>X bid → outcome</th>
        <th>Y bid → outcome</th></tr>${changedRows}</table>
      ${developerPanel()}
    </div>
  </div>`;
}

/**
 * Compact developer panel (registerBot snippet + log export/import),
 * shared by the comparison screen and the full developer page.
 */
export function developerPanel() {
  return `<h2 style="margin-top:10px">Developer: add your own bot</h2>
    <pre>registerBot({ name: "MyBot", blurb: "…",
  bid(state) { // state.order {size, ceiling, cost},
               // state.ownCapacity, ordersLeft, history
    return state.order.cost + 2; // int, or null to pass
  } });</pre>
    <div style="display:flex;gap:8px;margin-top:7px">
      <button class="btn" id="dev-export">⬇ Export duel log JSON</button>
      <button class="btn" id="dev-import">⬆ Import duel log JSON</button>
      <span class="chip" id="dev-msg">seed ${esc(view.seed)} · hash ${currentLog().hash}</span>
    </div>
    <textarea id="dev-json" placeholder="Export fills this box; paste a duel log here and Import to verify its hash and replay it."></textarea>`;
}

/** Wire the export/import buttons if the panel is on screen. */
function wireDeveloperPanel() {
  const messageEl = document.getElementById("dev-msg");
  const jsonBox = document.getElementById("dev-json");
  if (!messageEl || !jsonBox) return;
  document.getElementById("dev-export").onclick = () => {
    const log = currentLog();
    jsonBox.value = exportDuelLogJson(log);
    messageEl.textContent = "exported seed " + log.seed + " · hash " + log.hash;
  };
  document.getElementById("dev-import").onclick = () => {
    try {
      const verifiedLog = importDuelLogJson(jsonBox.value);
      view.importedLog = verifiedLog;
      view.botA = verifiedLog.bots[0];
      view.botB = verifiedLog.bots[1];
      view.seed = verifiedLog.seed;
      view.step = 1;
      messageEl.textContent =
        "import verified ✓ hash " + verifiedLog.hash + " — open Replay to step it";
    } catch (importError) {
      messageEl.textContent = "import failed: " + importError.message;
    }
  };
}

/** Screen 5: Developer page — bot interface + JSON export/import. */
export function renderDeveloperPage() {
  screenEl.innerHTML = `<div class="cols colsEq">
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
      <p class="note">Export the current duel (${esc(view.botA)} vs ${esc(view.botB)},
        seed ${esc(view.seed)}) as JSON, or paste a log to import it. Import recomputes the
        log hash and refuses a tampered file; a verified log replays on the Replay screen.</p>
      ${developerPanel()}
    </div>
  </div>`;
  wireDeveloperPanel();
}

// Tab registry: key (URL ?shot= value), tab label, render function.
const SCREEN_TABS = [
  ["arena", "Arena", renderArena],
  ["replay", "Replay", renderReplay],
  ["leaderboard", "Leaderboard", renderLeaderboard],
  ["versions", "Compare versions", renderVersionComparison],
  ["developer", "Developer", renderDeveloperPage],
];

/** Rebuild the tab bar and render the active screen from scratch. */
function render() {
  document.getElementById("tabs").innerHTML = SCREEN_TABS.map(([key, label]) =>
    `<button data-screen="${key}" class="${view.screen === key ? "on" : ""}">${label}</button>`).join("");
  for (const tabButton of document.querySelectorAll("#tabs button")) {
    tabButton.onclick = () => {
      stopPlayback();
      view.screen = tabButton.dataset.screen;
      render();
    };
  }
  const activeTab =
    SCREEN_TABS.find(([key]) => key === view.screen) || SCREEN_TABS[0];
  activeTab[2]();
  // The comparison screen embeds the developer panel; wire its buttons.
  if (view.screen === "versions") wireDeveloperPanel();
}

render();
