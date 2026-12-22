# botarena-replayable-duel-arena

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/badboy0771/botarena-replayable-duel-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/badboy0771/botarena-replayable-duel-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

**BotArena** — a replayable sealed-bid duel arena for autonomous bots. Two bot strategies
compete over 30 delivery orders (size 1–5 capacity units, price ceiling 8–28 points), played
twice with seats swapped. Each bot starts a leg with 24 capacity; a bid counts only if it is a
whole number above cost (3 points per unit), at most the ceiling, with capacity to spare.
The lowest valid bid wins — equal bids go to the fixed Seat 1 priority, shown on screen — and
the winner spends the capacity and earns bid − cost. Higher total wins; equal totals draw.

Five screens, all driven by the real engine in `game/src/duel-engine.js`:

1. **Arena / live duel** — pick bot A, bot B and a seed; play, pause, step forward/back and
   scrub through all 60 orders with sealed bids, winner, capacity and running score visible.
2. **Replay** — reopen any finished duel from its seed and step order by order, with the
   reason each order was won or lost. Seed and duel-log hash are shown in large type.
3. **Leaderboard** — round-robin of all seven built-in bots (each pair, both seat orders,
   8 seeds = 336 duels) with W/D/L, league points (3 per win, 1 per draw) and average score.
4. **Compare versions** — Taktik v1 (X) vs Taktik v2 (Y) against the same three opponents on
   the same seeds, with the score difference and the orders where the result changed.
5. **Developer** — the bot interface, plus JSON export/import of a full duel log
   (import recomputes and verifies the log hash).

Built-in bots (all deterministic): **Sprint** (minimum bid, wins volume), **Marge** (margin
bids near the ceiling), **Taktik v1** (capacity-adaptive), **Taktik v2** (tracks rival
capacity, harvests alone at the ceiling), **Zufall-fix** (seeded pseudo-random), **Sparsam**
(frugal, only rich orders) and **Konter** (undercuts the rival's winning margin from history).

Determinism: the same seed and the same two bots always produce exactly the same duel log
and hash, in the browser and in Node.

## Run it

```sh
node serve.ts
# open http://localhost:8080
```

No build step, no libraries, no network requests — static files under `game/`
(`game/index.html` at its root), served by any static HTTP server.

## Bot interface

A bot is a JavaScript object with a `bid(state)` function. It sees only what the rules
allow and returns a whole-number bid, or `null` to pass:

```js
import { registerBot } from "./src/bots.js";

registerBot({
  name: "MyBot",
  blurb: "one line on the strategy",
  bid(state) {
    // state = { seed, leg, seat,
    //           order: { index, size, ceiling, cost },
    //           ownCapacity, ordersLeft, history }
    const { size, ceiling, cost } = state.order;
    if (state.ownCapacity < size) return null;
    if (ceiling - cost < 4) return null;  // pass thin orders
    return cost + 2;                       // sealed bid
  },
});
```

## Add a bot

Add a factory like the ones in `game/src/bots.js`, register it with `registerBot(...)`,
and it appears in the Arena pickers, the round-robin leaderboard and version comparisons
automatically. Keep it deterministic: derive any randomness from `state.seed`
(see `zufallFixBot`) so replays reproduce exactly.

## Tests

```sh
node tests/engine.test.mjs
```

Covers order generation, bid validity, determinism, seat-swap totals, Seat 1 tie priority,
log export/import hash verification, the round-robin table and version comparison.

---

<sub>Entered on [make.fun](https://make.fun/?ref=k699ajzx&utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
