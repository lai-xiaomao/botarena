// League play and version comparison, built on the duel engine.
//
// Leaderboard: a round-robin of every built-in bot. Each pair meets on
// several seeds; every duel already plays the order sequence twice with
// the seats swapped, so both seat orders are covered in each meeting.
// League points are 3 for a win, 1 for a draw, 0 for a loss.
//
// Version comparison: bot X and bot Y (two versions of your bot, say) each
// face the same three opponents on the same seeds. Because the seeds and
// the seats are identical, every difference in the outcome is the version
// change, and the comparison lists the exact orders where it showed.

import { runDuel } from './engine.js';

export const LEAGUE_SEEDS = ['league-1', 'league-2', 'league-3', 'league-4', 'league-5', 'league-6'];
export const COMPARE_SEEDS = ['compare-1', 'compare-2', 'compare-3', 'compare-4', 'compare-5'];

export function runRoundRobin(bots, seeds = LEAGUE_SEEDS) {
  const table = new Map();
  for (const bot of bots) {
    table.set(bot.id, {
      bot, played: 0, wins: 0, draws: 0, losses: 0,
      points: 0, scoreFor: 0, scoreAgainst: 0,
    });
  }
  const meetings = [];
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      const x = bots[i];
      const y = bots[j];
      for (const seed of seeds) {
        const log = runDuel(x, y, seed);
        meetings.push(log);
        const rowX = table.get(x.id);
        const rowY = table.get(y.id);
        rowX.played++; rowY.played++;
        rowX.scoreFor += log.totals[x.id];
        rowX.scoreAgainst += log.totals[y.id];
        rowY.scoreFor += log.totals[y.id];
        rowY.scoreAgainst += log.totals[x.id];
        if (log.winner === x.id) { rowX.wins++; rowY.losses++; rowX.points += 3; }
        else if (log.winner === y.id) { rowY.wins++; rowX.losses++; rowY.points += 3; }
        else { rowX.draws++; rowY.draws++; rowX.points += 1; rowY.points += 1; }
      }
    }
  }
  const rows = [...table.values()].map((row) => ({
    ...row,
    averageScore: row.played ? row.scoreFor / row.played : 0,
    scoreDiff: row.scoreFor - row.scoreAgainst,
  }));
  rows.sort((a, b) =>
    b.points - a.points ||
    b.scoreDiff - a.scoreDiff ||
    b.averageScore - a.averageScore ||
    a.bot.id.localeCompare(b.bot.id));
  rows.forEach((row, index) => { row.rank = index + 1; });
  return { rows, meetings, seeds };
}

// What one bot earned on one order of one leg, from that bot's point of
// view: 'won +4', 'lost', 'nobody', with the bid it made.
function orderOutcome(log, botId, legIndex, orderIndex) {
  const event = log.legs[legIndex].events[orderIndex];
  const seat = log.legs[legIndex].seats.A === botId ? 'A' : 'B';
  const bid = event.bids[seat];
  if (event.winner === botId) return { kind: 'won', bid, profit: event.profit, event };
  if (event.winner === null) return { kind: 'nobody', bid, profit: 0, event };
  return { kind: 'lost', bid, profit: 0, event };
}

export function compareVersions(botX, botY, opponents, seeds = COMPARE_SEEDS) {
  const runs = [];
  const changedOrders = [];
  let totalX = 0;
  let totalY = 0;
  let winsX = 0;
  let winsY = 0;
  let drawsX = 0;
  let drawsY = 0;

  for (const opponent of opponents) {
    for (const seed of seeds) {
      const logX = runDuel(botX, opponent, seed);
      const logY = runDuel(botY, opponent, seed);
      totalX += logX.totals[botX.id];
      totalY += logY.totals[botY.id];
      if (logX.winner === botX.id) winsX++; else if (logX.winner === null) drawsX++;
      if (logY.winner === botY.id) winsY++; else if (logY.winner === null) drawsY++;
      runs.push({ opponent, seed, logX, logY });

      for (let legIndex = 0; legIndex < 2; legIndex++) {
        for (let orderIndex = 0; orderIndex < logX.orders.length; orderIndex++) {
          const outX = orderOutcome(logX, botX.id, legIndex, orderIndex);
          const outY = orderOutcome(logY, botY.id, legIndex, orderIndex);
          if (outX.kind !== outY.kind || outX.profit !== outY.profit) {
            changedOrders.push({
              opponentId: opponent.id,
              seed,
              leg: legIndex + 1,
              orderIndex,
              size: outX.event.size,
              ceiling: outX.event.ceiling,
              x: { kind: outX.kind, bid: outX.bid, profit: outX.profit },
              y: { kind: outY.kind, bid: outY.bid, profit: outY.profit },
              swing: outY.profit - outX.profit,
            });
          }
        }
      }
    }
  }

  changedOrders.sort((a, b) => Math.abs(b.swing) - Math.abs(a.swing));
  return {
    botX, botY, opponents, seeds, runs, changedOrders,
    totalX, totalY, diff: totalY - totalX,
    winsX, winsY, drawsX, drawsY,
    duels: runs.length,
  };
}
