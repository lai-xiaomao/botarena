// BotArena duel engine: sealed-bid delivery orders, fully deterministic.
//
// Rules implemented here (the brief, word for word):
//   * A duel is exactly 30 delivery orders. Each order needs 1 to 5 capacity
//     units and pays at most 8 to 28 points (its price ceiling).
//   * Each bot starts each playing of the sequence with 24 capacity units.
//   * On every order both bots see the order size, the price ceiling and
//     their own remaining capacity. Each submits one hidden integer bid, or
//     passes.
//   * A bid is valid only if it is above the bot's cost (3 points per
//     capacity unit), not above the price ceiling, and the bot has enough
//     capacity left.
//   * The lowest valid bid wins the order. On equal bids a fixed seat
//     priority decides: seat A wins ties, in both playings, always.
//   * The winner spends the capacity and earns its own bid minus its cost.
//   * The same order sequence is played twice with the seats swapped. The
//     higher total score wins the duel; equal totals are a draw.
//   * An order with no valid bid goes to nobody.
//
// The same seed and the same two bots always produce exactly the same duel
// log, byte for byte, and the log carries a short hash of itself.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const MIN_SIZE = 1;
export const MAX_SIZE = 5;
export const MIN_CEILING = 8;
export const MAX_CEILING = 28;
export const SEAT_PRIORITY = 'A'; // fixed: seat A wins equal bids
export const LOG_FORMAT = 'botarena-duel/1';

// ---------------------------------------------------------------------------
// Deterministic randomness: a string seed hashes to a 32-bit state and
// mulberry32 walks it. No Math.random anywhere in the engine or the bots.
// ---------------------------------------------------------------------------

export function hashSeed(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0) * 4294967296 + (h1 >>> 0);
}

export function makeRng(seedText) {
  let state = hashSeed(seedText) % 4294967296;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// cyrb53 over the canonical JSON of the log: the short hash shown on the
// arena and replay screens.
export function hashLog(logWithoutHash) {
  const text = canonicalJson(logWithoutHash);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const value = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return value.toString(16).padStart(14, '0');
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

export function orderCost(order) {
  return COST_PER_UNIT * order.size;
}

// The 30 orders of a duel, drawn from the seed alone. Sizes are 1..5 and
// ceilings 8..28. Most ceilings leave a margin above cost; about one order
// in seven is priced tight, sometimes at or below cost, so no valid bid
// exists and the order goes to nobody, exactly as the rules allow.
export function generateOrders(seed) {
  const random = makeRng('botarena/orders/' + String(seed));
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const roll = random();
    const size = roll < 0.26 ? 1 : roll < 0.52 ? 2 : roll < 0.76 ? 3 : roll < 0.90 ? 4 : 5;
    const cost = COST_PER_UNIT * size;
    let ceiling;
    if (random() < 0.06) {
      // Tight order: ceiling anywhere in 8..cost+2, possibly unprofitable.
      const top = Math.min(MAX_CEILING, cost + 2);
      ceiling = MIN_CEILING + Math.floor(random() * (top - MIN_CEILING + 1));
    } else {
      // Viable order: a margin of 1..(28-cost) above cost.
      ceiling = cost + 1 + Math.floor(Math.pow(random(), 0.55) * (MAX_CEILING - cost));
    }
    ceiling = Math.max(MIN_CEILING, Math.min(MAX_CEILING, ceiling));
    orders.push({ index: i, size, ceiling });
  }
  return orders;
}

// ---------------------------------------------------------------------------
// Bid validity
// ---------------------------------------------------------------------------

// Returns { valid, reason } for one submitted bid. A pass (null) is always
// allowed and is reported as valid:false with reason 'pass' so callers can
// tell "chose not to bid" from "bid refused".
export function validateBid(bid, order, capacityLeft) {
  if (bid === null || bid === undefined || bid === 'pass') {
    return { valid: false, pass: true, reason: 'pass' };
  }
  if (!Number.isInteger(bid)) return { valid: false, pass: false, reason: 'not an integer bid' };
  if (order.size > capacityLeft) return { valid: false, pass: false, reason: 'not enough capacity left' };
  if (bid <= orderCost(order)) return { valid: false, pass: false, reason: 'bid is not above cost' };
  if (bid > order.ceiling) return { valid: false, pass: false, reason: 'bid is above the price ceiling' };
  return { valid: true, pass: false, reason: 'valid' };
}

// ---------------------------------------------------------------------------
// Playing a duel
// ---------------------------------------------------------------------------

// The visible state handed to a bot function. It holds only what the brief
// lets a bot see: the order, its own capacity and score, the revealed
// history of this playing, and a deterministic random source seeded from
// the duel seed, the bot and the leg, so a bot that uses state.random()
// still replays identically.
function visibleState({ seed, leg, seat, botId, order, capacity, score, history }) {
  const random = makeRng(
    'botarena/bot/' + String(seed) + '/' + botId + '/leg' + leg + '/seat' + seat + '/order' + order.index,
  );
  return {
    orderIndex: order.index,
    ordersTotal: ORDERS_PER_DUEL,
    ordersLeft: ORDERS_PER_DUEL - order.index,
    size: order.size,
    ceiling: order.ceiling,
    cost: orderCost(order),
    capacity,
    score,
    seat,
    history: history.map((event) => ({ ...event })),
    random,
  };
}

function askBot(bot, state) {
  let bid;
  try {
    bid = bot.bid(state);
  } catch {
    return { bid: null, error: 'bot threw an error and was counted as passing' };
  }
  if (bid === undefined || bid === 'pass') bid = null;
  return { bid, error: null };
}

// One playing of the order sequence: botSeatA sits in seat A (tie priority),
// botSeatB in seat B. Both start with 24 capacity.
export function runLeg(orders, botSeatA, botSeatB, seed, leg) {
  const seats = { A: botSeatA, B: botSeatB };
  const capacity = { A: START_CAPACITY, B: START_CAPACITY };
  const score = { A: 0, B: 0 };
  const events = [];

  for (const order of orders) {
    const submitted = {};
    const verdict = {};
    for (const seat of ['A', 'B']) {
      const bot = seats[seat];
      const state = visibleState({
        seed, leg, seat, botId: bot.id, order,
        capacity: capacity[seat], score: score[seat], history: events,
      });
      const { bid, error } = askBot(bot, state);
      submitted[seat] = bid;
      verdict[seat] = { ...validateBid(bid, order, capacity[seat]), ...(error ? { error } : {}) };
    }

    let winnerSeat = null;
    let why;
    const a = verdict.A;
    const b = verdict.B;
    if (a.valid && b.valid) {
      if (submitted.A < submitted.B) { winnerSeat = 'A'; why = 'lower valid bid wins'; }
      else if (submitted.B < submitted.A) { winnerSeat = 'B'; why = 'lower valid bid wins'; }
      else { winnerSeat = SEAT_PRIORITY; why = 'equal bids: seat ' + SEAT_PRIORITY + ' has fixed priority'; }
    } else if (a.valid) {
      winnerSeat = 'A';
      why = b.pass ? 'only valid bid (opponent passed)' : 'only valid bid (opponent bid refused: ' + b.reason + ')';
    } else if (b.valid) {
      winnerSeat = 'B';
      why = a.pass ? 'only valid bid (opponent passed)' : 'only valid bid (opponent bid refused: ' + a.reason + ')';
    } else {
      why = 'no valid bid: the order goes to nobody';
    }

    let profit = 0;
    if (winnerSeat) {
      profit = submitted[winnerSeat] - orderCost(order);
      capacity[winnerSeat] -= order.size;
      score[winnerSeat] += profit;
    }

    events.push({
      leg,
      index: order.index,
      size: order.size,
      ceiling: order.ceiling,
      cost: orderCost(order),
      bids: { A: submitted.A, B: submitted.B },
      valid: { A: a.valid, B: b.valid },
      refused: {
        A: a.valid || a.pass ? null : a.reason,
        B: b.valid || b.pass ? null : b.reason,
      },
      winnerSeat,
      winner: winnerSeat ? seats[winnerSeat].id : null,
      profit,
      why,
      capacityAfter: { A: capacity.A, B: capacity.B },
      scoreAfter: { A: score.A, B: score.B },
    });
  }

  return {
    leg,
    seats: { A: botSeatA.id, B: botSeatB.id },
    events,
    score: { A: score.A, B: score.B },
    capacityLeft: { A: capacity.A, B: capacity.B },
  };
}

// A full duel between bot X and bot Y on a seed: the sequence is played
// twice, seats swapped, each playing starting from 24 capacity. Returns the
// complete duel log, hash included. This log is what the app exports as
// JSON and what the replay screen steps through.
export function runDuel(botX, botY, seed) {
  const orders = generateOrders(seed);
  const leg1 = runLeg(orders, botX, botY, seed, 1);
  const leg2 = runLeg(orders, botY, botX, seed, 2);
  const totals = {
    [botX.id]: leg1.score.A + leg2.score.B,
    [botY.id]: leg1.score.B + leg2.score.A,
  };
  const winner = totals[botX.id] > totals[botY.id] ? botX.id
    : totals[botY.id] > totals[botX.id] ? botY.id
    : null;
  const log = {
    format: LOG_FORMAT,
    seed: String(seed),
    bots: { x: botX.id, y: botY.id },
    seatPriority: SEAT_PRIORITY,
    rules: {
      ordersPerDuel: ORDERS_PER_DUEL,
      startCapacity: START_CAPACITY,
      costPerUnit: COST_PER_UNIT,
    },
    orders,
    legs: [leg1, leg2],
    totals,
    winner,
    result: winner === null ? 'draw' : 'win',
  };
  log.hash = hashLog(log);
  return log;
}

// ---------------------------------------------------------------------------
// Log export / import
// ---------------------------------------------------------------------------

export function exportDuelLog(log) {
  return JSON.stringify(log, null, 2);
}

// Parse and verify an imported duel log. Throws with a readable message on
// anything malformed; verifies the embedded hash against the content.
export function importDuelLog(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch {
    throw new Error('That is not valid JSON.');
  }
  if (!log || typeof log !== 'object') throw new Error('The log is not a JSON object.');
  if (log.format !== LOG_FORMAT) throw new Error('Expected format "' + LOG_FORMAT + '".');
  if (typeof log.seed !== 'string') throw new Error('The log has no seed.');
  if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_DUEL) {
    throw new Error('The log must hold exactly ' + ORDERS_PER_DUEL + ' orders.');
  }
  if (!Array.isArray(log.legs) || log.legs.length !== 2) {
    throw new Error('The log must hold two playings (legs).');
  }
  for (const leg of log.legs) {
    if (!Array.isArray(leg.events) || leg.events.length !== ORDERS_PER_DUEL) {
      throw new Error('Each playing must hold exactly ' + ORDERS_PER_DUEL + ' events.');
    }
  }
  if (typeof log.hash !== 'string') throw new Error('The log has no hash.');
  const { hash, ...unsigned } = log;
  if (hashLog(unsigned) !== hash) {
    throw new Error('Hash mismatch: this log was changed after it was exported.');
  }
  return log;
}

// Every event of a duel in playing order, leg 1 then leg 2: the timeline
// the arena and replay screens step through.
export function duelTimeline(log) {
  return [...log.legs[0].events, ...log.legs[1].events];
}
