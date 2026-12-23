// BotArena built-in bots — seven deterministic strategies that span the
// design space from "bid the minimum on everything" to "read the public
// history and undercut". They exist to make the arena interesting on
// first load and to give the version-comparison screen a real v1 -> v2
// story; the developer page shows how to register more.
//
// The bot interface (also printed on the developer screen):
//
//   const myBot = {
//     name: "MyBot",
//     blurb: "one line on the strategy",
//     bid(state) { return 12; }   // integer bid, or null to pass
//   };
//   registerBot(myBot);
//
// state = { seed, leg, seat,
//           order: { index, size, ceiling, cost },   // cost = 3 * size
//           ownCapacity, ordersLeft, history }       // public rows so far
// A bid counts only if cost < bid <= ceiling and ownCapacity >= size.
// Every bot here is deterministic: same state, same bid, every run —
// that is what makes seed-based replay exact.

import { seededRandom } from "./duel-engine.js";

/**
 * Shared safety net for every strategy below: round to a whole number,
 * and turn anything the engine would reject (no capacity, at/below
 * cost, above ceiling) into a clean pass. Bots can therefore think in
 * "what price do I want?" terms and never emit an invalid bid by
 * accident; passing is always legal.
 */
const legalBidOrPass = (state, wantedBid) => {
  const { size, ceiling, cost } = state.order;
  if (state.ownCapacity < size) return null;
  const roundedBid = Math.round(wantedBid);
  if (roundedBid <= cost || roundedBid > ceiling) return null;
  return roundedBid;
};

/** Margin on offer for this order: ceiling minus serving cost. */
const marginOnOffer = (state) => state.order.ceiling - state.order.cost;

/**
 * Sprint: always the minimum valid bid (cost + 1). Wins almost every
 * contested order early, earns 1 point each, and is out of capacity
 * long before the leg ends — the cautionary tale of the league table.
 */
export function sprintBot() {
  return {
    name: "Sprint",
    blurb: "minimum valid bid (cost+1) — wins volume, empties capacity early",
    bid(state) {
      return legalBidOrPass(state, state.order.cost + 1);
    },
  };
}

/**
 * Marge: the opposite pole. Only plays orders with at least 7 points of
 * margin and bids ceiling - 2, so each win pays well; the cost is
 * losing every order a cheaper rival wants.
 */
export function margeBot() {
  return {
    name: "Marge",
    blurb: "bids ceiling-2 for margin; passes thin orders (margin under 7)",
    bid(state) {
      if (marginOnOffer(state) < 7) return null;
      return legalBidOrPass(state, state.order.ceiling - 2);
    },
  };
}

/**
 * Taktik v1: the baseline adaptive bot. It prices by capacity pressure
 * — capacity per remaining order — bidding a small share of the margin
 * while capacity is plentiful and demanding more as it gets scarce.
 * Its flaw, which v2 fixes: it never looks at the rival or at order
 * size, so it happily spends scarce units on fat, thin orders.
 */
export function taktikBot() {
  return {
    name: "Taktik v1",
    blurb: "adapts: cheap bids while capacity is plentiful, margin bids when scarce",
    bid(state) {
      const { ceiling, cost } = state.order;
      const margin = ceiling - cost;
      if (margin < 2) return null;
      const capacityPressure =
        state.ownCapacity / Math.max(1, state.ordersLeft + 1);
      const marginShare = capacityPressure > 0.9 ? 0.15
        : capacityPressure > 0.5 ? 0.35
        : 0.6;
      return legalBidOrPass(
        state, cost + Math.max(1, Math.ceil(margin * marginShare)));
    },
  };
}

/**
 * Rival capacity left, reconstructed from public history: everyone
 * starts a leg at 24, and every order the rival won spent its size.
 * The engine never hands this over directly — inferring it is a
 * legitimate, intended use of the public rows.
 */
const rivalCapacityLeft = (state) => {
  const rivalUnitsSpent = state.history
    .filter((row) => row.winner && row.winnerSeat !== state.seat)
    .reduce((runningTotal, row) => runningTotal + row.size, 0);
  return 24 - rivalUnitsSpent;
};

/**
 * Taktik v2: the improved version the comparison screen measures
 * against v1. Three ideas v1 lacked, in priority order:
 *  1. If the rival cannot carry this order, there is no auction — bid
 *     the ceiling and harvest the whole margin.
 *  2. Price by margin density (points per capacity unit), not raw
 *     margin: small rich orders are cheap to serve, fat thin ones are
 *     capacity traps and get passed while capacity is scarce.
 *  3. Near the end of the leg, leftover capacity is worthless, so
 *     spend it at cost + 1 rather than taking it home.
 */
export function taktikV2Bot() {
  return {
    name: "Taktik v2",
    blurb: "v2: tracks rival capacity, harvests alone at ceiling, passes fat early orders",
    bid(state) {
      const { size, ceiling, cost } = state.order;
      const margin = ceiling - cost;
      if (margin < 2 || state.ownCapacity < size) return null;
      if (rivalCapacityLeft(state) < size) {
        return legalBidOrPass(state, ceiling); // alone: take it all
      }
      const marginDensity = margin / size; // points per capacity unit
      const capacityScarcity =
        state.ownCapacity / Math.max(1, state.ordersLeft + 1);
      if (state.ordersLeft <= 4 && state.ownCapacity > size) {
        return legalBidOrPass(state, cost + 1); // spend expiring leftovers
      }
      if (marginDensity >= 4.5) {
        return legalBidOrPass(
          state, cost + Math.max(1, Math.ceil(margin * 0.2)));
      }
      if (size <= 2 && margin >= 4) return legalBidOrPass(state, cost + 2);
      if (capacityScarcity < 0.55) return null; // save units for richer orders
      if (marginDensity >= 3) {
        return legalBidOrPass(state, cost + Math.ceil(margin * 0.35));
      }
      return null;
    },
  };
}

/**
 * Zufall-fix: seeded pseudo-random bidding. It looks erratic — passes
 * about a third of orders, bids anywhere in (cost, ceiling] — but the
 * stream is derived from seed + leg + order index, so a replay
 * reproduces every "random" bid exactly. The name is the joke: fixed
 * randomness.
 */
export function zufallFixBot() {
  return {
    name: "Zufall-fix",
    blurb: "seeded pseudo-random bid in (cost, ceiling] — deterministic per seed",
    bid(state) {
      const { ceiling, cost } = state.order;
      const margin = ceiling - cost;
      if (margin < 1) return null;
      const drawNext = seededRandom(
        "zufall:" + state.seed + ":" + state.leg + ":" + state.order.index);
      if (drawNext() < 0.35) return null;
      return legalBidOrPass(
        state, cost + 1 + Math.floor(drawNext() * margin));
    },
  };
}

/**
 * Sparsam ("frugal"): hoards capacity for genuinely rich orders only —
 * margin 9 or more — and then bids the midpoint, keeping half the
 * margin if it wins. Often finishes with capacity unspent; that is the
 * strategy's known cost.
 */
export function sparsamBot() {
  return {
    name: "Sparsam",
    blurb: "only bids when ceiling beats cost by 9+, at mid price",
    bid(state) {
      const margin = marginOnOffer(state);
      if (margin < 9) return null;
      return legalBidOrPass(
        state, state.order.cost + Math.ceil(margin / 2));
    },
  };
}

/**
 * Konter ("counter"): a history reader. From the rival's past wins it
 * estimates the smallest margin share the rival has been willing to
 * win at, then bids a little under that share — just cheap enough to
 * steal the next order, no cheaper than necessary. With no history yet
 * it falls back to a neutral 30% share.
 */
export function konterBot() {
  return {
    name: "Konter",
    blurb: "learns the rival's winning margin from history and undercuts it",
    bid(state) {
      const { ceiling, cost } = state.order;
      const margin = ceiling - cost;
      if (margin < 2) return null;
      const rivalWinningRows = state.history.filter(
        (row) => row.winner && row.winnerSeat !== state.seat);
      let targetShare = 0.3;
      if (rivalWinningRows.length) {
        const rivalShares = rivalWinningRows.map(
          (row) => row.earned / Math.max(1, row.ceiling - row.cost));
        targetShare = Math.max(0.05, Math.min(...rivalShares) - 0.08);
      }
      return legalBidOrPass(
        state, cost + Math.max(1, Math.ceil(margin * targetShare)));
    },
  };
}

// Registry: name -> bot, insertion-ordered, so pickers and the league
// table list bots in the order they were registered. Registering a bot
// with an existing name replaces it (handy while developing a v2).
const botRegistry = new Map();

/** Register a bot so it appears in the arena, league and comparison. */
export function registerBot(bot) {
  if (!bot || typeof bot.name !== "string" || typeof bot.bid !== "function") {
    throw new Error("a bot is { name, blurb, bid(state) -> integer | null }");
  }
  botRegistry.set(bot.name, bot);
  return bot;
}

/** Every registered bot, in registration order. */
export function allBots() {
  return [...botRegistry.values()];
}

/** Look a bot up by name; unknown names fall back to the first bot. */
export function botByName(name) {
  return botRegistry.get(name) || allBots()[0];
}

// The seven built-ins, registered at module load so the arena, the
// round-robin leaderboard and the comparison screen share one roster.
const builtInFactories = [
  sprintBot, margeBot, taktikBot, taktikV2Bot,
  zufallFixBot, sparsamBot, konterBot,
];
for (const makeBot of builtInFactories) {
  registerBot(makeBot());
}
