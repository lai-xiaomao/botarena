// BotArena engine tests. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  generateOrders, validateBid, runDuel, runLeg, orderCost,
  exportDuelLog, importDuelLog, hashLog, canonicalJson,
  ORDERS_PER_DUEL, START_CAPACITY,
} from '../game/src/engine.js';
import { BUILT_IN_BOTS, createBotRegistry, compileCustomBot } from '../game/src/bots.js';
import { runRoundRobin, compareVersions } from '../game/src/league.js';

const byId = (id) => BUILT_IN_BOTS.find((bot) => bot.id === id);
const passBot = { id: 'passer', name: 'Passer', version: '1.0', bid: () => null };
const lowBot = {
  id: 'low', name: 'Low', version: '1.0',
  bid: (state) => (state.size <= state.capacity && state.cost + 1 <= state.ceiling ? state.cost + 1 : null),
};

test('orders: exactly 30, sizes 1-5, ceilings 8-28', () => {
  for (const seed of ['a', 'arena-7', 'league-1', '12345', '']) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, ORDERS_PER_DUEL);
    for (const order of orders) {
      assert.ok(order.size >= 1 && order.size <= 5, 'size in range');
      assert.ok(order.ceiling >= 8 && order.ceiling <= 28, 'ceiling in range');
      assert.equal(orderCost(order), 3 * order.size);
    }
  }
});

test('determinism: same seed and bots give byte-identical logs and hash', () => {
  const a = runDuel(byId('taktik-v2'), byId('zufall-fix'), 'arena-7');
  const b = runDuel(byId('taktik-v2'), byId('zufall-fix'), 'arena-7');
  assert.equal(canonicalJson(a), canonicalJson(b));
  assert.equal(a.hash, b.hash);
  const { hash, ...unsigned } = a;
  assert.equal(hashLog(unsigned), hash);
  const other = runDuel(byId('taktik-v2'), byId('zufall-fix'), 'arena-8');
  assert.notEqual(other.hash, a.hash);
});

test('bid validity: above cost, at most ceiling, integer, capacity fits', () => {
  const order = { index: 0, size: 2, ceiling: 20 }; // cost 6
  assert.equal(validateBid(7, order, 24).valid, true);
  assert.equal(validateBid(20, order, 24).valid, true);
  assert.equal(validateBid(6, order, 24).valid, false, 'bid at cost is refused');
  assert.equal(validateBid(5, order, 24).valid, false, 'bid below cost is refused');
  assert.equal(validateBid(21, order, 24).valid, false, 'bid above ceiling is refused');
  assert.equal(validateBid(7.5, order, 24).valid, false, 'non-integer is refused');
  assert.equal(validateBid(7, order, 1).valid, false, 'oversize for capacity is refused');
  assert.equal(validateBid(null, order, 24).pass, true, 'pass is a pass, not a refusal');
});

test('scoring: winner spends capacity and earns bid minus cost', () => {
  const orders = [{ index: 0, size: 2, ceiling: 20 }];
  const bidder = { id: 'bidder', name: 'Bidder', version: '1', bid: () => 11 };
  const leg = runLeg(orders, bidder, passBot, 'seed', 1);
  const event = leg.events[0];
  assert.equal(event.winnerSeat, 'A');
  assert.equal(event.profit, 11 - 6);
  assert.equal(event.capacityAfter.A, START_CAPACITY - 2);
  assert.equal(event.scoreAfter.A, 5);
  assert.equal(event.capacityAfter.B, START_CAPACITY);
});

test('lowest valid bid wins; equal bids go to seat A (fixed priority)', () => {
  const orders = [{ index: 0, size: 1, ceiling: 28 }];
  const bid9 = { id: 'b9', name: 'B9', version: '1', bid: () => 9 };
  const bid7 = { id: 'b7', name: 'B7', version: '1', bid: () => 7 };
  assert.equal(runLeg(orders, bid9, bid7, 's', 1).events[0].winnerSeat, 'B');
  assert.equal(runLeg(orders, bid7, bid9, 's', 1).events[0].winnerSeat, 'A');
  assert.equal(runLeg(orders, bid7, { ...bid7, id: 'b7b' }, 's', 1).events[0].winnerSeat, 'A');
});

test('no valid bid: the order goes to nobody and nothing is spent', () => {
  // size 5 costs 15 but the ceiling is 8: no bid can be valid.
  const orders = [{ index: 0, size: 5, ceiling: 8 }];
  const leg = runLeg(orders, lowBot, byId('sprint'), 's', 1);
  const event = leg.events[0];
  assert.equal(event.winner, null);
  assert.equal(event.profit, 0);
  assert.deepEqual(event.capacityAfter, { A: START_CAPACITY, B: START_CAPACITY });
  assert.deepEqual(event.scoreAfter, { A: 0, B: 0 });
});

test('refused bids lose to a valid bid and are reported', () => {
  const orders = [{ index: 0, size: 1, ceiling: 10 }];
  const cheat = { id: 'cheat', name: 'Cheat', version: '1', bid: () => 3 }; // at cost
  const leg = runLeg(orders, cheat, lowBot, 's', 1);
  assert.equal(leg.events[0].winnerSeat, 'B');
  assert.match(leg.events[0].refused.A, /not above cost/);
});

test('seat swap: leg 2 mirrors leg 1 seats, fresh 24 capacity each leg', () => {
  const log = runDuel(byId('sprint'), byId('marge'), 'swap-check');
  assert.deepEqual(log.legs[0].seats, { A: 'sprint', B: 'marge' });
  assert.deepEqual(log.legs[1].seats, { A: 'marge', B: 'sprint' });
  assert.deepEqual(log.orders, generateOrders('swap-check'), 'same sequence both legs');
  for (const leg of log.legs) {
    assert.equal(leg.events.length, ORDERS_PER_DUEL);
    const spentA = leg.events.filter((e) => e.winnerSeat === 'A').reduce((s, e) => s + e.size, 0);
    assert.equal(leg.capacityLeft.A, START_CAPACITY - spentA);
    assert.ok(leg.capacityLeft.A >= 0 && leg.capacityLeft.B >= 0, 'capacity never negative');
  }
  assert.equal(log.totals.sprint, log.legs[0].score.A + log.legs[1].score.B);
  assert.equal(log.totals.marge, log.legs[0].score.B + log.legs[1].score.A);
  const expectedWinner = log.totals.sprint === log.totals.marge ? null
    : log.totals.sprint > log.totals.marge ? 'sprint' : 'marge';
  assert.equal(log.winner, expectedWinner);
});

test('equal totals are a draw', () => {
  const log = runDuel(passBot, { ...passBot, id: 'passer-2' }, 'draw');
  assert.equal(log.winner, null);
  assert.equal(log.result, 'draw');
  assert.deepEqual(Object.values(log.totals), [0, 0]);
});

test('every built-in bot is deterministic and bids legally or passes', () => {
  assert.ok(BUILT_IN_BOTS.length >= 4, 'at least four built-in bots');
  for (const bot of BUILT_IN_BOTS) {
    const a = runDuel(bot, byId('taktik-v2'), 'bots-check');
    const b = runDuel(bot, byId('taktik-v2'), 'bots-check');
    assert.equal(a.hash, b.hash, bot.id + ' deterministic');
    for (const leg of a.legs) {
      for (const event of leg.events) {
        for (const seat of ['A', 'B']) {
          if (event.valid[seat]) {
            assert.ok(event.bids[seat] > event.cost && event.bids[seat] <= event.ceiling);
          }
        }
      }
    }
  }
});

test('bot state shows only the visible state', () => {
  let seen = null;
  const spy = {
    id: 'spy', name: 'Spy', version: '1',
    bid(state) { if (!seen) seen = { ...state }; return null; },
  };
  runDuel(spy, passBot, 'spy-seed');
  assert.ok(seen);
  for (const key of ['orderIndex', 'ordersLeft', 'size', 'ceiling', 'cost', 'capacity', 'score', 'seat', 'history', 'random']) {
    assert.ok(key in seen, 'state has ' + key);
  }
  assert.ok(!('opponentBid' in seen) && !('opponentCapacity' in seen), 'no opponent secrets');
  assert.equal(seen.capacity, START_CAPACITY);
});

test('export/import round-trips and tampering is caught by the hash', () => {
  const log = runDuel(byId('endspurt'), byId('sparfuchs'), 'export-1');
  const imported = importDuelLog(exportDuelLog(log));
  assert.equal(imported.hash, log.hash);
  assert.deepEqual(imported.totals, log.totals);
  const tampered = exportDuelLog(log).replace('"profit": 1', '"profit": 9');
  if (tampered !== exportDuelLog(log)) {
    assert.throws(() => importDuelLog(tampered), /Hash mismatch/);
  }
  assert.throws(() => importDuelLog('not json'), /not valid JSON/);
  assert.throws(() => importDuelLog('{"format":"other"}'), /Expected format/);
});

test('leaderboard: round-robin points, records and averages add up', () => {
  const { rows, meetings } = runRoundRobin(BUILT_IN_BOTS, ['league-1', 'league-2']);
  const n = BUILT_IN_BOTS.length;
  assert.equal(meetings.length, (n * (n - 1)) / 2 * 2);
  for (const row of rows) {
    assert.equal(row.played, (n - 1) * 2);
    assert.equal(row.wins + row.draws + row.losses, row.played);
    assert.equal(row.points, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.averageScore - row.scoreFor / row.played) < 1e-9);
  }
  const totalPoints = rows.reduce((s, r) => s + r.points, 0);
  const decisive = meetings.filter((m) => m.winner !== null).length;
  assert.equal(totalPoints, decisive * 3 + (meetings.length - decisive) * 2);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i - 1].points >= rows[i].points, 'sorted by points');
  }
});

test('version comparison: same opponents and seeds, changed orders listed', () => {
  const opponents = [byId('sprint'), byId('marge'), byId('zufall-fix')];
  const result = compareVersions(byId('taktik-v1'), byId('taktik-v2'), opponents);
  assert.equal(result.duels, 3 * result.seeds.length);
  assert.equal(result.diff, result.totalY - result.totalX);
  const swingSum = result.changedOrders.reduce((s, c) => s + c.swing, 0);
  assert.equal(swingSum, result.diff, 'order swings account for the whole difference');
  for (const change of result.changedOrders) {
    assert.ok(opponents.some((o) => o.id === change.opponentId));
    assert.ok(result.seeds.includes(change.seed));
  }
  const identical = compareVersions(byId('sprint'), byId('sprint'), opponents);
  assert.equal(identical.diff, 0);
  assert.equal(identical.changedOrders.length, 0);
});

test('custom bots compile, register and play', () => {
  const registry = createBotRegistry();
  const bot = compileCustomBot({
    id: 'My Bot!', name: 'My Bot',
    source: 'return state.size <= state.capacity && state.cost + 2 <= state.ceiling ? state.cost + 2 : null;',
  });
  assert.equal(bot.id, 'my-bot');
  registry.register(bot);
  assert.ok(registry.has('my-bot'));
  const log = runDuel(bot, byId('sprint'), 'custom-1');
  assert.equal(log.bots.x, 'my-bot');
  assert.throws(() => compileCustomBot({ id: '', name: 'x', source: 'return 1;' }), /Give your bot an id/);
  assert.throws(() => compileCustomBot({ id: 'x', name: 'x', source: 'return (' }), /does not parse/);
});
