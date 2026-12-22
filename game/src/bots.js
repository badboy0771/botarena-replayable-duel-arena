// BotArena built-in bots. The bot interface (developer page):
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
// Every bot here is deterministic: same state, same bid, every run.

import { seededRandom } from "./duel-engine.js";

const clampBid = (state, bid) => {
  const { size, ceiling, cost } = state.order;
  if (state.ownCapacity < size) return null;
  const b = Math.round(bid);
  if (b <= cost || b > ceiling) return null;
  return b;
};

/** Sprint: bids the minimum valid price to win volume, burns capacity fast. */
export function sprintBot() {
  return {
    name: "Sprint",
    blurb: "minimum valid bid (cost+1) — wins volume, empties capacity early",
    bid(state) {
      return clampBid(state, state.order.cost + 1);
    },
  };
}

/** Marge: bids near the ceiling for margin, passes on thin orders. */
export function margeBot() {
  return {
    name: "Marge",
    blurb: "bids ceiling-2 for margin; passes thin orders (margin under 7)",
    bid(state) {
      const { ceiling, cost } = state.order;
      if (ceiling - cost < 7) return null;
      return clampBid(state, ceiling - 2);
    },
  };
}

/** Taktik v1: adapts to remaining capacity vs orders left. */
export function taktikBot() {
  return {
    name: "Taktik v1",
    blurb: "adapts: cheap bids while capacity is plentiful, margin bids when scarce",
    bid(state) {
      const { size, ceiling, cost } = state.order;
      if (ceiling - cost < 2) return null;
      const pressure = state.ownCapacity / Math.max(1, state.ordersLeft + 1);
      const share = pressure > 0.9 ? 0.15 : pressure > 0.5 ? 0.35 : 0.6;
      return clampBid(state, cost + Math.max(1, Math.ceil((ceiling - cost) * share)));
    },
  };
}

/**
 * Taktik v2: the improved version used on the comparison screen.
 * Small orders are cheap to serve, so bid near cost; large orders eat
 * scarce capacity, so demand margin; late in the leg, spend what is left.
 */
export function taktikV2Bot() {
  return {
    name: "Taktik v2",
    blurb: "v2: tracks rival capacity, harvests alone at ceiling, passes fat early orders",
    bid(state) {
      const { size, ceiling, cost } = state.order;
      const margin = ceiling - cost;
      if (margin < 2 || state.ownCapacity < size) return null;
      // Rival capacity is public: 24 minus the sizes of orders it won.
      const rivalSpent = state.history
        .filter((r) => r.winner && r.winnerSeat !== state.seat)
        .reduce((sum, r) => sum + r.size, 0);
      const rivalCapacity = 24 - rivalSpent;
      if (rivalCapacity < size) return clampBid(state, ceiling); // alone: take it all
      const density = margin / size;               // points on offer per capacity unit
      const scarcity = state.ownCapacity / Math.max(1, state.ordersLeft + 1);
      if (state.ordersLeft <= 4 && state.ownCapacity > size) {
        return clampBid(state, cost + 1);          // spend leftovers before they expire
      }
      if (density >= 4.5) return clampBid(state, cost + Math.max(1, Math.ceil(margin * 0.2)));
      if (size <= 2 && margin >= 4) return clampBid(state, cost + 2);
      if (scarcity < 0.55) return null;            // preserve capacity for richer orders
      if (density >= 3) return clampBid(state, cost + Math.ceil(margin * 0.35));
      return null;
    },
  };
}

/** Zufall-fix: seeded pseudo-random bid — random-looking, fully replayable. */
export function zufallFixBot() {
  return {
    name: "Zufall-fix",
    blurb: "seeded pseudo-random bid in (cost, ceiling] — deterministic per seed",
    bid(state) {
      const { ceiling, cost } = state.order;
      if (ceiling - cost < 1) return null;
      const rng = seededRandom(
        "zufall:" + state.seed + ":" + state.leg + ":" + state.order.index);
      if (rng() < 0.35) return null;
      return clampBid(state, cost + 1 + Math.floor(rng() * (ceiling - cost)));
    },
  };
}

/** Sparsam: frugal — only rich orders, mid-price bid, hoards capacity. */
export function sparsamBot() {
  return {
    name: "Sparsam",
    blurb: "only bids when ceiling beats cost by 9+, at mid price",
    bid(state) {
      const { ceiling, cost } = state.order;
      if (ceiling - cost < 9) return null;
      return clampBid(state, cost + Math.ceil((ceiling - cost) / 2));
    },
  };
}

/** Konter: reads public history, undercuts the rival's typical winning bid. */
export function konterBot() {
  return {
    name: "Konter",
    blurb: "learns the rival's winning margin from history and undercuts it",
    bid(state) {
      const { ceiling, cost } = state.order;
      if (ceiling - cost < 2) return null;
      const rivalWins = state.history.filter(
        (r) => r.winner && r.winnerSeat !== state.seat);
      let share = 0.3;
      if (rivalWins.length) {
        const margins = rivalWins.map((r) => r.earned / Math.max(1, r.ceiling - r.cost));
        share = Math.max(0.05, Math.min(...margins) - 0.08);
      }
      return clampBid(state, cost + Math.max(1, Math.ceil((ceiling - cost) * share)));
    },
  };
}

const registry = new Map();

/** Register a bot so it appears in the arena, league and comparison. */
export function registerBot(bot) {
  if (!bot || typeof bot.name !== "string" || typeof bot.bid !== "function") {
    throw new Error("a bot is { name, blurb, bid(state) -> integer | null }");
  }
  registry.set(bot.name, bot);
  return bot;
}

export function allBots() {
  return [...registry.values()];
}

export function botByName(name) {
  return registry.get(name) || allBots()[0];
}

for (const make of [sprintBot, margeBot, taktikBot, taktikV2Bot, zufallFixBot, sparsamBot, konterBot]) {
  registerBot(make());
}
