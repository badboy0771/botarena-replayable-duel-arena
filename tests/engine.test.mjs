// BotArena engine tests: determinism, bid validity, seat swap, hash round-trip.
// Run: node tests/engine.test.mjs
import assert from "node:assert";
import {
  generateOrders, validateBid, runDuel, runRoundRobin, compareBotVersions,
  exportDuelLogJson, importDuelLogJson,
} from "../game/src/duel-engine.js";
import { allBots, botByName } from "../game/src/bots.js";

// Orders obey the brief: 30 orders, size 1-5, ceiling 8-28, cost 3/unit.
for (const seed of ["1", "42", "20261222"]) {
  const orders = generateOrders(seed);
  assert.equal(orders.length, 30);
  for (const o of orders) {
    assert.ok(o.size >= 1 && o.size <= 5);
    assert.ok(o.ceiling >= 8 && o.ceiling <= 28);
    assert.equal(o.cost, 3 * o.size);
  }
}
// Same seed, same orders.
assert.deepEqual(generateOrders("7"), generateOrders("7"));

// Bid validity: above cost, at most ceiling, whole, capacity enough.
const order = { index: 1, size: 2, ceiling: 14, cost: 6 };
assert.equal(validateBid(6, order, 24).valid, false);   // not above cost
assert.equal(validateBid(15, order, 24).valid, false);  // above ceiling
assert.equal(validateBid(9.5, order, 24).valid, false); // not whole
assert.equal(validateBid(9, order, 1).valid, false);    // capacity
assert.equal(validateBid(null, order, 24).valid, false); // pass
assert.equal(validateBid(9, order, 24).valid, true);

// Determinism: same seed + bots = identical log and hash.
const a = botByName("Taktik v2"), b = botByName("Marge");
const log1 = runDuel("20261222", a, b);
const log2 = runDuel("20261222", a, b);
assert.equal(log1.hash, log2.hash);
assert.deepEqual(log1.legs, log2.legs);
assert.notEqual(runDuel("99", a, b).hash, log1.hash);

// Seat swap: leg 2 seats are leg 1 seats reversed; totals are leg sums.
assert.deepEqual(log1.legs[0][0].seats, ["Taktik v2", "Marge"]);
assert.deepEqual(log1.legs[1][0].seats, ["Marge", "Taktik v2"]);
assert.equal(log1.totals["Taktik v2"],
  log1.legs[0][29].scoreAfter[0] + log1.legs[1][29].scoreAfter[1]);

// Every row is internally consistent with the rules.
for (const row of [...log1.legs[0], ...log1.legs[1]]) {
  if (row.winner) {
    const bid = row.bids[row.winnerSeat];
    assert.ok(bid > row.cost && bid <= row.ceiling);
    assert.equal(row.earned, bid - row.cost);
  } else {
    assert.equal(row.earned, 0);
  }
  assert.ok(row.capacityAfter[0] >= 0 && row.capacityAfter[1] >= 0);
}

// Tie goes to Seat 1: two identical minimum bidders tie on order 1.
const twin = (name) => ({ name, blurb: "", bid: (s) => s.order.cost + 1 });
const tieLog = runDuel("20261222", twin("TwinA"), twin("TwinB"));
assert.equal(tieLog.legs[0][0].winner, "TwinA");
assert.match(tieLog.legs[0][0].reason, /Seat 1 priority/);
assert.equal(tieLog.legs[1][0].winner, "TwinB"); // seats swapped

// Export/import round-trip verifies the hash; tampering is refused.
assert.equal(importDuelLogJson(exportDuelLogJson(log1)).hash, log1.hash);
const tampered = JSON.parse(exportDuelLogJson(log1));
tampered.totals["Marge"] += 100;
assert.throws(() => importDuelLogJson(JSON.stringify(tampered)), /hash mismatch/);

// Round-robin: 7 bots, W+D+L = played, points = 3W + D.
const league = runRoundRobin(allBots(), ["11", "42"]);
for (const r of league.rows) {
  assert.equal(r.won + r.drawn + r.lost, r.played);
  assert.equal(r.points, 3 * r.won + r.drawn);
}

// Version comparison runs X and Y on identical opponents/seeds.
const cmp = compareBotVersions(botByName("Taktik v1"), botByName("Taktik v2"),
  [botByName("Sprint"), botByName("Marge"), botByName("Zufall-fix")],
  ["20261222", "7", "42", "99", "1234"]);
assert.equal(cmp.perOpponent.length, 3);
assert.ok(cmp.changedOrders.length > 0);

console.log("all BotArena engine tests passed; duel hash", log1.hash, log1.result);
