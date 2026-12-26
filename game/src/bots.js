// The built-in BotArena bots, and the bot interface they all implement.
//
// A bot is a plain object:
//   {
//     id: 'sprint',            // stable identifier used in duel logs
//     name: 'Sprint',          // shown on screen
//     version: '1.0',
//     blurb: 'One line about how it bids.',
//     bid(state) { ... }       // returns an integer bid, or null to pass
//   }
//
// `state` is everything the brief lets a bot see on an order:
//   orderIndex   0..29, which order this is
//   ordersTotal  30
//   ordersLeft   orders remaining including this one
//   size         capacity units this order needs (1..5)
//   ceiling      the most this order pays (8..28)
//   cost         3 * size; a valid bid must be above this
//   capacity     your own remaining capacity (you start each playing at 24)
//   score        your own score so far in this playing
//   seat         'A' or 'B' (seat A wins equal bids)
//   history      revealed events of this playing so far
//   random()     deterministic random in [0,1), seeded from the duel seed,
//                your bot id, the leg and the order: using it keeps the
//                duel replayable byte for byte
//
// Return an integer strictly above `cost` and at most `ceiling`, with
// `size <= capacity`, or return null to pass. Anything else is refused and
// counts as no bid. Bots must be deterministic: same state, same bid.

function clampBid(state, wanted) {
  if (state.size > state.capacity) return null;
  const bid = Math.round(wanted);
  if (bid <= state.cost || bid > state.ceiling) return null;
  return bid;
}

// Sprint: bids the lowest profitable price on everything it can carry.
// Wins volume, earns 1 point per order, and burns its 24 capacity early.
export const sprintBot = {
  id: 'sprint',
  name: 'Sprint',
  version: '1.0',
  blurb: 'Bids cost + 1 on every order it can carry. Wins volume, earns a point at a time.',
  bid(state) {
    return clampBid(state, state.cost + 1);
  },
};

// Marge: only plays for margin. Demands roughly 2.2 points per capacity
// unit and passes on thin orders, so its capacity lasts but it wins less.
export const margeBot = {
  id: 'marge',
  name: 'Marge',
  version: '1.0',
  blurb: 'Bids for margin: wants about 1.2 points per unit and passes on thin orders.',
  bid(state) {
    const wanted = state.cost + Math.ceil(state.size * 1.2);
    if (wanted > state.ceiling) {
      // Late in the playing, unused capacity is worthless: take what is there.
      if (state.ordersLeft <= 6 && state.capacity >= state.size) return clampBid(state, state.cost + 1);
      return null;
    }
    return clampBid(state, wanted);
  },
};

// Sparfuchs: capacity is precious. Only bids when the margin per unit is
// rich, and prefers small orders that leave room for better ones.
export const sparfuchsBot = {
  id: 'sparfuchs',
  name: 'Sparfuchs',
  version: '1.0',
  blurb: 'Guards its capacity: bids only on rich margins, prefers small orders.',
  bid(state) {
    const marginAvailable = state.ceiling - state.cost;
    const perUnit = marginAvailable / state.size;
    if (state.ordersLeft > 8 && perUnit < 1.7) return null;
    if (state.ordersLeft > 4 && perUnit < 1.0) return null;
    const wanted = state.cost + Math.max(1, Math.floor(marginAvailable * 0.62));
    return clampBid(state, wanted);
  },
};

// Endspurt: patient early, hungry late. Conserves capacity for the last
// third of the sequence, then bids to win almost everything.
export const endspurtBot = {
  id: 'endspurt',
  name: 'Endspurt',
  version: '1.0',
  blurb: 'Patient early, hungry late: saves capacity, then bids to win the run-in.',
  bid(state) {
    const progress = state.orderIndex / state.ordersTotal;
    if (progress < 0.55) {
      const wanted = state.cost + Math.ceil(state.size * 1.6);
      return wanted <= state.ceiling ? clampBid(state, wanted) : null;
    }
    if (progress < 0.8) return clampBid(state, state.cost + Math.max(1, Math.ceil(state.size * 1.1)));
    return clampBid(state, state.cost + 1);
  },
};

// Taktik v1: adapts its margin to scarcity. When capacity is plentiful
// relative to the orders left it bids low; when capacity is scarce it
// demands more per unit. The first version used a crude scarcity ratio.
export const taktikV1Bot = {
  id: 'taktik-v1',
  name: 'Taktik',
  version: '1.0',
  blurb: 'Adapts margin to remaining capacity and orders left (first version).',
  bid(state) {
    if (state.size > state.capacity) return null;
    const scarcity = state.capacity / Math.max(1, state.ordersLeft);
    const perUnit = scarcity > 1.6 ? 0.4 : scarcity > 0.9 ? 0.9 : 1.6;
    const wanted = state.cost + Math.max(1, Math.ceil(state.size * perUnit));
    if (wanted > state.ceiling) {
      return state.ordersLeft <= 5 ? clampBid(state, state.cost + 1) : null;
    }
    return clampBid(state, wanted);
  },
};

// Taktik v2: the same idea, tuned. It prices against the expected remaining
// demand (about 3 units an order), keeps a reserve while many orders are
// left, spends freely in the endgame, and shades its bid down on large
// orders where one win eats a fifth of its capacity.
export const taktikV2Bot = {
  id: 'taktik-v2',
  name: 'Taktik',
  version: '2.0',
  blurb: 'Adapts margin to capacity, orders left and order size (tuned version).',
  bid(state) {
    if (state.size > state.capacity) return null;
    const expectedDemand = state.ordersLeft * 3;
    const supplyRatio = state.capacity / Math.max(1, expectedDemand);
    let perUnit;
    if (state.ordersLeft <= 4) perUnit = 0.4; // endgame: spend it or lose it
    else if (supplyRatio > 0.85) perUnit = 0.5;
    else if (supplyRatio > 0.55) perUnit = 0.9;
    else if (supplyRatio > 0.35) perUnit = 1.3;
    else perUnit = 1.8;
    if (state.size >= 4) perUnit *= 0.85; // large orders: shade to win them
    if (state.size === 1) perUnit *= 1.25; // small orders: capacity is cheap to spend
    const wanted = state.cost + Math.max(1, Math.ceil(state.size * perUnit));
    if (wanted > state.ceiling) {
      const margin = state.ceiling - state.cost;
      if (margin >= 1 && (state.ordersLeft <= 7 || supplyRatio > 0.8)) {
        return clampBid(state, state.ceiling);
      }
      return null;
    }
    return clampBid(state, wanted);
  },
};

// Zufall-fix: seeded pseudo-random. Picks a random margin inside the
// ceiling and passes about one order in six. The randomness comes from
// state.random(), so every duel still replays exactly.
export const zufallFixBot = {
  id: 'zufall-fix',
  name: 'Zufall-fix',
  version: '1.0',
  blurb: 'Seeded pseudo-random margins, passes about one order in six. Still deterministic.',
  bid(state) {
    if (state.size > state.capacity) return null;
    const marginAvailable = state.ceiling - state.cost;
    if (marginAvailable < 1) return null;
    if (state.random() < 0.16) return null;
    const margin = 1 + Math.floor(state.random() * marginAvailable);
    return clampBid(state, state.cost + margin);
  },
};

export const BUILT_IN_BOTS = [
  sprintBot,
  margeBot,
  taktikV1Bot,
  taktikV2Bot,
  sparfuchsBot,
  endspurtBot,
  zufallFixBot,
];

export function botLabel(bot) {
  return bot.name + ' v' + bot.version;
}

// A registry the app extends with developer-defined bots at runtime.
export function createBotRegistry(extraBots = []) {
  const bots = new Map();
  for (const bot of [...BUILT_IN_BOTS, ...extraBots]) bots.set(bot.id, bot);
  return {
    list: () => [...bots.values()],
    get: (id) => bots.get(id),
    has: (id) => bots.has(id),
    register(bot) {
      if (!bot || typeof bot.id !== 'string' || typeof bot.bid !== 'function') {
        throw new Error('A bot needs an id string and a bid(state) function.');
      }
      bots.set(bot.id, bot);
      return bot;
    },
  };
}

// Compile a bot from developer-supplied source: the source is the body of
// bid(state), e.g. "return state.cost + 2;". It runs in the page, offline,
// with no access to anything but the state it is handed.
export function compileCustomBot({ id, name, source }) {
  const cleanId = String(id || '').trim().toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleanId) throw new Error('Give your bot an id (letters, digits, dashes).');
  let fn;
  try {
    fn = new Function('state', '"use strict";\n' + source);
  } catch (err) {
    throw new Error('Your bot code does not parse: ' + err.message);
  }
  return {
    id: cleanId,
    name: String(name || cleanId),
    version: 'custom',
    blurb: 'Developer-defined bot, compiled in the browser.',
    bid(state) {
      const result = fn(state);
      return result === undefined ? null : result;
    },
  };
}
