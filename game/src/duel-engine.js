// BotArena duel engine: deterministic sealed-bid delivery duels.
// Rules (exact): 30 orders, size 1-5, ceiling 8-28 pts; each bot starts each
// leg with 24 capacity; a bid is valid only if integer, above cost
// (3 pts per capacity unit), at most the ceiling, and capacity suffices.
// Lowest valid bid wins; equal bids go to the fixed seat priority (Seat 1).
// Winner spends the capacity and earns bid - cost. The same 30 orders are
// played twice with seats swapped; higher total wins, equal totals draw.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = 0; // Seat 1 (left) wins every tie, shown in the UI.

/** Deterministic string seed -> 32-bit state (xmur3). */
export function hashSeedString(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

/** mulberry32 PRNG: same seed, same stream, everywhere. */
export function seededRandom(seed) {
  let a = hashSeedString(String(seed))();
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The 30 delivery orders for a seed: size 1-5, ceiling 8-28 points. */
export function generateOrders(seed) {
  const rng = seededRandom("orders:" + seed);
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const size = 1 + Math.floor(rng() * 5);
    const ceiling = 8 + Math.floor(rng() * 21);
    orders.push({ index: i + 1, size, ceiling, cost: COST_PER_UNIT * size });
  }
  return orders;
}

/** Why a bid is valid or not; null bid means the bot passed. */
export function validateBid(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return { valid: false, why: "passed" };
  if (!Number.isInteger(bid)) return { valid: false, why: "not a whole number" };
  if (capacityLeft < order.size) return { valid: false, why: "not enough capacity" };
  if (bid <= order.cost) return { valid: false, why: "bid not above cost " + order.cost };
  if (bid > order.ceiling) return { valid: false, why: "bid above ceiling " + order.ceiling };
  return { valid: true, why: "valid" };
}

/**
 * Play one leg: seats[0] holds the fixed tie priority.
 * Each bot is called with only what it may see: the order, its own
 * capacity, orders left, its seat and the public history of this leg.
 */
export function playLeg(seed, leg, seats, orders) {
  const capacity = [START_CAPACITY, START_CAPACITY];
  const score = [0, 0];
  const history = [];
  const rows = [];
  for (const order of orders) {
    const bids = seats.map((bot, seat) => {
      const state = {
        seed, leg, seat,
        order: { index: order.index, size: order.size, ceiling: order.ceiling, cost: order.cost },
        ownCapacity: capacity[seat],
        ordersLeft: ORDERS_PER_DUEL - order.index,
        history: history.slice(),
      };
      const raw = bot.bid(state);
      return raw === null || raw === undefined ? null : raw;
    });
    const checks = bids.map((bid, seat) => validateBid(bid, order, capacity[seat]));
    let winnerSeat = -1;
    let reason;
    const validSeats = [0, 1].filter((s) => checks[s].valid);
    if (validSeats.length === 0) {
      reason = bids.every((b) => b === null)
        ? "both passed — order goes to nobody"
        : "no valid bid — order goes to nobody";
    } else if (validSeats.length === 1) {
      winnerSeat = validSeats[0];
      reason = seats[winnerSeat].name + " placed the only valid bid";
    } else if (bids[0] === bids[1]) {
      winnerSeat = SEAT_PRIORITY;
      reason = "equal bids " + bids[0] + " — fixed Seat 1 priority decides";
    } else {
      winnerSeat = bids[0] < bids[1] ? 0 : 1;
      reason = "lowest valid bid wins (" + bids[winnerSeat] + " < " + bids[1 - winnerSeat] + ")";
    }
    let earned = 0;
    if (winnerSeat >= 0) {
      capacity[winnerSeat] -= order.size;
      earned = bids[winnerSeat] - order.cost;
      score[winnerSeat] += earned;
    }
    const row = {
      leg, index: order.index, size: order.size, ceiling: order.ceiling, cost: order.cost,
      seats: [seats[0].name, seats[1].name],
      bids: [bids[0], bids[1]],
      bidNotes: [checks[0].why, checks[1].why],
      winner: winnerSeat >= 0 ? seats[winnerSeat].name : null,
      winnerSeat, earned, reason,
      capacityAfter: [capacity[0], capacity[1]],
      scoreAfter: [score[0], score[1]],
    };
    rows.push(row);
    history.push(row);
  }
  return { rows, capacity, score };
}

/**
 * A full duel: same orders twice, seats swapped for leg 2, so each bot
 * holds the Seat 1 tie priority once. Totals decide; equal totals draw.
 */
export function runDuel(seed, botA, botB) {
  const orders = generateOrders(seed);
  const leg1 = playLeg(seed, 1, [botA, botB], orders);
  const leg2 = playLeg(seed, 2, [botB, botA], orders);
  const totals = {
    [botA.name]: leg1.score[0] + leg2.score[1],
    [botB.name]: leg1.score[1] + leg2.score[0],
  };
  const winner = totals[botA.name] === totals[botB.name]
    ? null
    : (totals[botA.name] > totals[botB.name] ? botA.name : botB.name);
  const log = {
    format: "botarena-duel-log/v1",
    seed: String(seed),
    bots: [botA.name, botB.name],
    seatPriority: "Seat 1 wins ties (fixed); seats swap for leg 2",
    orders,
    legs: [leg1.rows, leg2.rows],
    totals,
    winner,
    result: winner ? winner + " wins " + totals[botA.name] + "–" + totals[botB.name]
      : "draw " + totals[botA.name] + "–" + totals[botB.name],
  };
  log.hash = hashDuelLog(log);
  return log;
}

/** Short stable hash of the whole duel log (cyrb53, hex, grouped). */
export function hashDuelLog(log) {
  const text = JSON.stringify([log.seed, log.bots, log.legs, log.totals]);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  return (hex.slice(0, 4) + "-" + hex.slice(4, 8) + "-" + hex.slice(8, 12)).toUpperCase();
}

/** Export a full duel log as JSON text (developer page). */
export function exportDuelLogJson(log) {
  return JSON.stringify(log, null, 2);
}

/** Import + verify a duel log JSON: recomputes the hash and checks it. */
export function importDuelLogJson(text) {
  const log = JSON.parse(text);
  if (log.format !== "botarena-duel-log/v1") throw new Error("not a botarena-duel-log/v1 file");
  const recomputed = hashDuelLog(log);
  if (log.hash && log.hash !== recomputed) {
    throw new Error("hash mismatch: file says " + log.hash + ", log hashes to " + recomputed);
  }
  log.hash = recomputed;
  return log;
}

/** Round-robin league: every pair, both seat orders are inside runDuel. */
export function runRoundRobin(bots, seeds) {
  const table = new Map(bots.map((b) => [b.name, {
    name: b.name, played: 0, won: 0, drawn: 0, lost: 0, points: 0, scoreFor: 0,
  }]));
  const matrix = {};
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      let wi = 0, wj = 0, dr = 0;
      for (const seed of seeds) {
        // Both seat orders: A-vs-B and B-vs-A on the same seed.
        for (const [x, y] of [[bots[i], bots[j]], [bots[j], bots[i]]]) {
          const log = runDuel(seed, x, y);
          const tx = table.get(x.name), ty = table.get(y.name);
          tx.played++; ty.played++;
          tx.scoreFor += log.totals[x.name];
          ty.scoreFor += log.totals[y.name];
          if (!log.winner) { tx.drawn++; ty.drawn++; tx.points += 1; ty.points += 1; dr++; }
          else if (log.winner === x.name) { tx.won++; ty.lost++; tx.points += 3; if (x === bots[i]) wi++; else wj++; }
          else { ty.won++; tx.lost++; ty.points += 3; if (y === bots[i]) wi++; else wj++; }
        }
      }
      matrix[bots[i].name + " vs " + bots[j].name] = { a: wi, draws: dr, b: wj };
    }
  }
  const rows = [...table.values()]
    .map((r) => ({ ...r, avgScore: r.played ? r.scoreFor / r.played : 0 }))
    .sort((a, b) => b.points - a.points || b.avgScore - a.avgScore);
  return { rows, matrix };
}

/**
 * Version comparison: version X and version Y each duel the same three
 * opponents on the same seeds. Returns per-opponent totals, the score
 * difference, and every order (first opponent, first seed, leg 1) whose
 * outcome changed between the X duel and the Y duel.
 */
export function compareBotVersions(botX, botY, opponents, seeds) {
  const perOpponent = opponents.map((opp) => {
    let xScore = 0, yScore = 0, xWins = 0, yWins = 0, draws = 0;
    for (const seed of seeds) {
      const lx = runDuel(seed, botX, opp);
      const ly = runDuel(seed, botY, opp);
      xScore += lx.totals[botX.name];
      yScore += ly.totals[botY.name];
      if (lx.winner === botX.name) xWins++; else if (!lx.winner) draws++;
      if (ly.winner === botY.name) yWins++; else if (!ly.winner) draws++;
    }
    return { opponent: opp.name, xScore, yScore, diff: yScore - xScore, xWins, yWins, draws };
  });
  const changedOrders = [];
  const opp = opponents[0];
  const seed = seeds[0];
  const lx = runDuel(seed, botX, opp);
  const ly = runDuel(seed, botY, opp);
  for (let leg = 0; leg < 2; leg++) {
    for (let i = 0; i < ORDERS_PER_DUEL; i++) {
      const rx = lx.legs[leg][i], ry = ly.legs[leg][i];
      const xWon = rx.winner === botX.name, yWon = ry.winner === botY.name;
      if (xWon !== yWon || rx.earned !== ry.earned) {
        changedOrders.push({
          leg: leg + 1, index: rx.index, size: rx.size, ceiling: rx.ceiling,
          xBid: leg === 0 ? rx.bids[0] : rx.bids[1],
          yBid: leg === 0 ? ry.bids[0] : ry.bids[1],
          xOutcome: xWon ? "won +" + rx.earned : (rx.winner ? "lost to " + opp.name : "nobody"),
          yOutcome: yWon ? "won +" + ry.earned : (ry.winner ? "lost to " + opp.name : "nobody"),
        });
      }
    }
  }
  return { perOpponent, changedOrders, detailOpponent: opp.name, detailSeed: seed };
}
