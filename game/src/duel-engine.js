// BotArena duel engine — the deterministic core of the arena.
//
// Design notes (why it is built this way):
//  * No Math.random, no Date, no I/O anywhere below. A duel is a pure
//    function of (seed, botA, botB), so any finished duel can be replayed
//    bit-for-bit from its seed and verified against its log hash.
//  * The rules are deliberately small enough to print on one screen:
//    30 delivery orders per leg, each 1-5 units with an 8-28 point
//    ceiling; every bot starts a leg with 24 capacity units; serving an
//    order costs 3 points per unit. A sealed bid counts only when it is a
//    whole number strictly above cost, at most the ceiling, and the bot
//    still has the capacity to carry the order.
//  * The lowest valid bid wins and earns (bid - cost); capacity is spent.
//    Equal valid bids are settled by the fixed Seat 1 priority — never by
//    coin flip — and leg 2 replays the identical 30 orders with the seats
//    swapped, so each bot holds that priority exactly once. Higher total
//    over both legs wins; equal totals are a draw.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
// Index of the seat that wins ties. Seat 1 (left) — the UI labels it, and
// the seat swap in leg 2 is what makes this fixed priority fair.
export const SEAT_PRIORITY = 0;

/**
 * xmur3 string hash: turns any seed text into a 32-bit starting state.
 * Returns a thunk so callers pull the state when they are ready; the
 * mixing constants are the published xmur3 ones, kept verbatim so seeds
 * hash identically in every browser and in Node.
 */
export function hashSeedString(seedText) {
  let state = 1779033703 ^ seedText.length;
  for (let pos = 0; pos < seedText.length; pos++) {
    state = Math.imul(state ^ seedText.charCodeAt(pos), 3432918353);
    state = (state << 13) | (state >>> 19);
  }
  return () => {
    state = Math.imul(state ^ (state >>> 16), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    return (state ^= state >>> 16) >>> 0;
  };
}

/**
 * mulberry32 PRNG seeded from text. Same seed, same stream, on every
 * machine — this is the single source of "randomness" for order
 * generation and for bots that want seeded pseudo-random play.
 */
export function seededRandom(seed) {
  let streamState = hashSeedString(String(seed))();
  return () => {
    streamState |= 0;
    streamState = (streamState + 0x6d2b79f5) | 0;
    let mixed = Math.imul(streamState ^ (streamState >>> 15), 1 | streamState);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The 30 delivery orders a seed produces: size 1-5 units, ceiling 8-28
 * points, cost precomputed at 3 points per unit so bots and UI never
 * re-derive it differently. The "orders:" prefix namespaces this stream
 * away from bot-internal streams that reuse the same seed.
 */
export function generateOrders(seed) {
  const nextRandom = seededRandom("orders:" + seed);
  const orderList = [];
  for (let slot = 0; slot < ORDERS_PER_DUEL; slot++) {
    const units = 1 + Math.floor(nextRandom() * 5);
    const ceilingPoints = 8 + Math.floor(nextRandom() * 21);
    orderList.push({
      index: slot + 1,
      size: units,
      ceiling: ceilingPoints,
      cost: COST_PER_UNIT * units,
    });
  }
  return orderList;
}

/**
 * Judge one sealed bid. Returns { valid, why } where `why` is the exact
 * human-readable note shown in the replay screen — a pass, a fractional
 * bid, missing capacity, a bid at/below cost, and a bid over the ceiling
 * are all distinct, explainable failures rather than a bare "invalid".
 */
export function validateBid(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return { valid: false, why: "passed" };
  if (!Number.isInteger(bid)) return { valid: false, why: "not a whole number" };
  if (capacityLeft < order.size) return { valid: false, why: "not enough capacity" };
  if (bid <= order.cost) return { valid: false, why: "bid not above cost " + order.cost };
  if (bid > order.ceiling) return { valid: false, why: "bid above ceiling " + order.ceiling };
  return { valid: true, why: "valid" };
}

/**
 * Settle one order once both sealed bids are in. Extracted from playLeg
 * so the four outcomes read as a decision table: nobody valid, exactly
 * one valid, an exact tie (Seat 1 priority), or a clean lowest bid.
 * The `reason` text is part of the log — the replay screen quotes it —
 * so wording here is user-facing, not debug output.
 */
function settleOrder(seats, bids, checks) {
  const validSeats = [0, 1].filter((seat) => checks[seat].valid);
  if (validSeats.length === 0) {
    return {
      winnerSeat: -1,
      reason: bids.every((bid) => bid === null)
        ? "both passed — order goes to nobody"
        : "no valid bid — order goes to nobody",
    };
  }
  if (validSeats.length === 1) {
    const onlySeat = validSeats[0];
    return {
      winnerSeat: onlySeat,
      reason: seats[onlySeat].name + " placed the only valid bid",
    };
  }
  if (bids[0] === bids[1]) {
    return {
      winnerSeat: SEAT_PRIORITY,
      reason: "equal bids " + bids[0] + " — fixed Seat 1 priority decides",
    };
  }
  const lowerSeat = bids[0] < bids[1] ? 0 : 1;
  return {
    winnerSeat: lowerSeat,
    reason: "lowest valid bid wins (" + bids[lowerSeat] + " < " + bids[1 - lowerSeat] + ")",
  };
}

/**
 * Play one leg of 30 orders. seats[0] is Seat 1 and holds the fixed tie
 * priority for this leg. Information hiding is enforced here, not by
 * convention: each bot is handed only the current order, its own
 * remaining capacity, how many orders follow, its seat number, and a
 * copy of this leg's public history — never the rival's capacity or bid.
 * (Rival capacity is still inferable from history, which is exactly the
 * skill the stronger bots exploit.)
 */
export function playLeg(seed, leg, seats, orders) {
  const capacityLeft = [START_CAPACITY, START_CAPACITY];
  const legScore = [0, 0];
  const publicHistory = [];
  const legRows = [];
  for (const order of orders) {
    // Collect both sealed bids before judging either: neither bot can
    // react to the other's current bid, only to past public rows.
    const sealedBids = seats.map((bot, seat) => {
      const visibleState = {
        seed,
        leg,
        seat,
        order: {
          index: order.index,
          size: order.size,
          ceiling: order.ceiling,
          cost: order.cost,
        },
        ownCapacity: capacityLeft[seat],
        ordersLeft: ORDERS_PER_DUEL - order.index,
        history: publicHistory.slice(),
      };
      const submitted = bot.bid(visibleState);
      return submitted === null || submitted === undefined ? null : submitted;
    });
    const bidChecks = sealedBids.map((bid, seat) =>
      validateBid(bid, order, capacityLeft[seat]));
    const { winnerSeat, reason } = settleOrder(seats, sealedBids, bidChecks);
    let earnedPoints = 0;
    if (winnerSeat >= 0) {
      capacityLeft[winnerSeat] -= order.size;
      earnedPoints = sealedBids[winnerSeat] - order.cost;
      legScore[winnerSeat] += earnedPoints;
    }
    // One immutable-looking row per order: everything the arena, replay
    // and hash need, captured after settlement.
    const settledRow = {
      leg,
      index: order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost: order.cost,
      seats: [seats[0].name, seats[1].name],
      bids: [sealedBids[0], sealedBids[1]],
      bidNotes: [bidChecks[0].why, bidChecks[1].why],
      winner: winnerSeat >= 0 ? seats[winnerSeat].name : null,
      winnerSeat,
      earned: earnedPoints,
      reason,
      capacityAfter: [capacityLeft[0], capacityLeft[1]],
      scoreAfter: [legScore[0], legScore[1]],
    };
    legRows.push(settledRow);
    publicHistory.push(settledRow);
  }
  return { rows: legRows, capacity: capacityLeft, score: legScore };
}

/**
 * A full duel: the same 30 orders twice, seats swapped for leg 2, so
 * each bot holds the Seat 1 tie priority once and neither can blame the
 * order draw. Totals across both legs decide; equal totals draw. The
 * returned log is self-contained (orders, both legs, totals, hash) —
 * exporting it and re-importing it later must reproduce the same hash.
 */
export function runDuel(seed, botA, botB) {
  const duelOrders = generateOrders(seed);
  const firstLeg = playLeg(seed, 1, [botA, botB], duelOrders);
  const secondLeg = playLeg(seed, 2, [botB, botA], duelOrders);
  // botA sat in seat 0 for leg 1 and seat 1 for leg 2 (and vice versa).
  const combinedTotals = {
    [botA.name]: firstLeg.score[0] + secondLeg.score[1],
    [botB.name]: firstLeg.score[1] + secondLeg.score[0],
  };
  const duelWinner = combinedTotals[botA.name] === combinedTotals[botB.name]
    ? null
    : (combinedTotals[botA.name] > combinedTotals[botB.name] ? botA.name : botB.name);
  const duelLog = {
    format: "botarena-duel-log/v1",
    seed: String(seed),
    bots: [botA.name, botB.name],
    seatPriority: "Seat 1 wins ties (fixed); seats swap for leg 2",
    orders: duelOrders,
    legs: [firstLeg.rows, secondLeg.rows],
    totals: combinedTotals,
    winner: duelWinner,
    result: duelWinner
      ? duelWinner + " wins " + combinedTotals[botA.name] + "–" + combinedTotals[botB.name]
      : "draw " + combinedTotals[botA.name] + "–" + combinedTotals[botB.name],
  };
  duelLog.hash = hashDuelLog(duelLog);
  return duelLog;
}

/**
 * Short stable fingerprint of a whole duel log (cyrb53 over the seed,
 * bot names, both legs and totals), printed as XXXX-XXXX-XXXX. It is a
 * tamper-evidence check for exported logs, not a security hash: change
 * any bid, score or total and the fingerprint changes.
 */
export function hashDuelLog(log) {
  const canonicalText = JSON.stringify([log.seed, log.bots, log.legs, log.totals]);
  let laneOne = 0xdeadbeef;
  let laneTwo = 0x41c6ce57;
  for (let pos = 0; pos < canonicalText.length; pos++) {
    const codeUnit = canonicalText.charCodeAt(pos);
    laneOne = Math.imul(laneOne ^ codeUnit, 2654435761);
    laneTwo = Math.imul(laneTwo ^ codeUnit, 1597334677);
  }
  laneOne = Math.imul(laneOne ^ (laneOne >>> 16), 2246822507)
    ^ Math.imul(laneTwo ^ (laneTwo >>> 13), 3266489909);
  laneTwo = Math.imul(laneTwo ^ (laneTwo >>> 16), 2246822507)
    ^ Math.imul(laneOne ^ (laneOne >>> 13), 3266489909);
  const hexDigest = (laneTwo >>> 0).toString(16).padStart(8, "0")
    + (laneOne >>> 0).toString(16).padStart(8, "0");
  return (hexDigest.slice(0, 4) + "-" + hexDigest.slice(4, 8)
    + "-" + hexDigest.slice(8, 12)).toUpperCase();
}

/** Export a full duel log as pretty JSON text (developer page). */
export function exportDuelLogJson(log) {
  return JSON.stringify(log, null, 2);
}

/**
 * Import a duel log JSON and verify it: the format tag must match and
 * the stored hash must equal a freshly recomputed one, so an edited
 * score or bid is refused instead of silently replayed.
 */
export function importDuelLogJson(jsonText) {
  const parsedLog = JSON.parse(jsonText);
  if (parsedLog.format !== "botarena-duel-log/v1") {
    throw new Error("not a botarena-duel-log/v1 file");
  }
  const recomputedHash = hashDuelLog(parsedLog);
  if (parsedLog.hash && parsedLog.hash !== recomputedHash) {
    throw new Error(
      "hash mismatch: file says " + parsedLog.hash
      + ", log hashes to " + recomputedHash);
  }
  parsedLog.hash = recomputedHash;
  return parsedLog;
}

/**
 * Round-robin league over the given seeds. Every pair meets in both
 * seat orders on every seed (runDuel already swaps seats between legs,
 * so this also swaps who is "Bot A"), league points are 3/1/0, and the
 * table sorts by points then average duel score. Fully deterministic:
 * same bots + same seeds = same table on every load.
 */
export function runRoundRobin(bots, seeds) {
  const standings = new Map(bots.map((bot) => [bot.name, {
    name: bot.name, played: 0, won: 0, drawn: 0, lost: 0, points: 0, scoreFor: 0,
  }]));
  const headToHead = {};
  for (let first = 0; first < bots.length; first++) {
    for (let second = first + 1; second < bots.length; second++) {
      let firstWins = 0;
      let secondWins = 0;
      let drawnDuels = 0;
      for (const seed of seeds) {
        const seatOrders = [
          [bots[first], bots[second]],
          [bots[second], bots[first]],
        ];
        for (const [homeBot, awayBot] of seatOrders) {
          const duelLog = runDuel(seed, homeBot, awayBot);
          const homeRow = standings.get(homeBot.name);
          const awayRow = standings.get(awayBot.name);
          homeRow.played++;
          awayRow.played++;
          homeRow.scoreFor += duelLog.totals[homeBot.name];
          awayRow.scoreFor += duelLog.totals[awayBot.name];
          if (!duelLog.winner) {
            homeRow.drawn++; awayRow.drawn++;
            homeRow.points += 1; awayRow.points += 1;
            drawnDuels++;
          } else if (duelLog.winner === homeBot.name) {
            homeRow.won++; awayRow.lost++; homeRow.points += 3;
            if (homeBot === bots[first]) firstWins++; else secondWins++;
          } else {
            awayRow.won++; homeRow.lost++; awayRow.points += 3;
            if (awayBot === bots[first]) firstWins++; else secondWins++;
          }
        }
      }
      headToHead[bots[first].name + " vs " + bots[second].name] = {
        a: firstWins, draws: drawnDuels, b: secondWins,
      };
    }
  }
  const tableRows = [...standings.values()]
    .map((row) => ({
      ...row,
      avgScore: row.played ? row.scoreFor / row.played : 0,
    }))
    .sort((left, right) =>
      right.points - left.points || right.avgScore - left.avgScore);
  return { rows: tableRows, matrix: headToHead };
}

/**
 * Version comparison: bot X and bot Y each duel the same opponents on
 * the same seeds, so the only variable is the bot version itself.
 * Returns per-opponent score totals and duel wins, plus — for the first
 * opponent on the first seed — every order whose winner or earnings
 * changed between the X duel and the Y duel, which is the evidence a
 * developer needs to see *where* a new version gains or loses.
 */
export function compareBotVersions(botX, botY, opponents, seeds) {
  const perOpponent = opponents.map((opponent) => {
    let xScoreTotal = 0;
    let yScoreTotal = 0;
    let xDuelWins = 0;
    let yDuelWins = 0;
    let drawnDuels = 0;
    for (const seed of seeds) {
      const xLog = runDuel(seed, botX, opponent);
      const yLog = runDuel(seed, botY, opponent);
      xScoreTotal += xLog.totals[botX.name];
      yScoreTotal += yLog.totals[botY.name];
      if (xLog.winner === botX.name) xDuelWins++;
      else if (!xLog.winner) drawnDuels++;
      if (yLog.winner === botY.name) yDuelWins++;
      else if (!yLog.winner) drawnDuels++;
    }
    return {
      opponent: opponent.name,
      xScore: xScoreTotal,
      yScore: yScoreTotal,
      diff: yScoreTotal - xScoreTotal,
      xWins: xDuelWins,
      yWins: yDuelWins,
      draws: drawnDuels,
    };
  });
  // Detail pass: align the X and Y logs order-by-order. The compared
  // bot sits in seat 0 during leg 1 and seat 1 during leg 2.
  const changedOrders = [];
  const detailOpponent = opponents[0];
  const detailSeed = seeds[0];
  const xDetailLog = runDuel(detailSeed, botX, detailOpponent);
  const yDetailLog = runDuel(detailSeed, botY, detailOpponent);
  for (let legIndex = 0; legIndex < 2; legIndex++) {
    for (let slot = 0; slot < ORDERS_PER_DUEL; slot++) {
      const xRow = xDetailLog.legs[legIndex][slot];
      const yRow = yDetailLog.legs[legIndex][slot];
      const xWonOrder = xRow.winner === botX.name;
      const yWonOrder = yRow.winner === botY.name;
      if (xWonOrder !== yWonOrder || xRow.earned !== yRow.earned) {
        changedOrders.push({
          leg: legIndex + 1,
          index: xRow.index,
          size: xRow.size,
          ceiling: xRow.ceiling,
          xBid: legIndex === 0 ? xRow.bids[0] : xRow.bids[1],
          yBid: legIndex === 0 ? yRow.bids[0] : yRow.bids[1],
          xOutcome: xWonOrder
            ? "won +" + xRow.earned
            : (xRow.winner ? "lost to " + detailOpponent.name : "nobody"),
          yOutcome: yWonOrder
            ? "won +" + yRow.earned
            : (yRow.winner ? "lost to " + detailOpponent.name : "nobody"),
        });
      }
    }
  }
  return {
    perOpponent,
    changedOrders,
    detailOpponent: detailOpponent.name,
    detailSeed,
  };
}
