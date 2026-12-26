// BotArena app: five screens over one deterministic duel engine.
//   Arena      pick two bots and a seed, watch the duel order by order
//   Replay     open any finished duel from its seed, step through why
//              each order was won or lost, seed and log hash in large type
//   Leaderboard round-robin of all built-in bots, both seat orders
//   Compare    two bot versions against the same opponents on same seeds
//   Developer  the bot interface, a custom-bot editor, log export/import
//
// Screenshot mode: ?shot=arena|replay|league|compare&seed=<seed> opens a
// screen in a fixed state for the entry screenshots (see shots.json).

import {
  runDuel, duelTimeline, exportDuelLog, importDuelLog, ORDERS_PER_DUEL,
} from './engine.js';
import { createBotRegistry, compileCustomBot, botLabel } from './bots.js';
import { runRoundRobin, compareVersions } from './league.js';

const registry = createBotRegistry();
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// ---------------------------------------------------------------------------
// Screen switching
// ---------------------------------------------------------------------------

function showScreen(name) {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('is-active', tab.dataset.screen === name);
  });
  document.querySelectorAll('.screen').forEach((screen) => {
    screen.classList.toggle('is-active', screen.id === 'screen-' + name);
  });
}
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => showScreen(tab.dataset.screen));
});

// ---------------------------------------------------------------------------
// Bot pickers
// ---------------------------------------------------------------------------

const PICKERS = [
  'arena-bot-x', 'arena-bot-y', 'replay-bot-x', 'replay-bot-y',
  'compare-bot-x', 'compare-bot-y',
];

function fillPickers(keepSelection = true) {
  for (const id of PICKERS) {
    const select = $(id);
    const previous = keepSelection ? select.value : '';
    select.innerHTML = '';
    for (const bot of registry.list()) {
      const option = document.createElement('option');
      option.value = bot.id;
      option.textContent = botLabel(bot);
      select.appendChild(option);
    }
    if (previous && registry.has(previous)) select.value = previous;
  }
}

function pickedBot(selectId) {
  return registry.get($(selectId).value) || registry.list()[0];
}

function bidText(bid, refused) {
  if (bid === null || bid === undefined) return 'pass';
  return refused ? bid + ' ✕' : String(bid);
}

function winnerName(log, event) {
  if (!event.winner) return 'nobody';
  const bot = registry.get(event.winner);
  return bot ? botLabel(bot) : event.winner;
}

// ---------------------------------------------------------------------------
// Arena: a live duel, revealed order by order over the 60-event timeline
// (leg 1, then leg 2 with seats swapped). The log is computed up front by
// the deterministic engine; playback only reveals it.
// ---------------------------------------------------------------------------

const arena = {
  log: null,
  revealed: 0, // 0..60 events shown
  timer: null,
};

function arenaNewDuel() {
  const botX = pickedBot('arena-bot-x');
  const botY = pickedBot('arena-bot-y');
  const seed = $('arena-seed').value.trim() || 'seed-5';
  arena.log = runDuel(botX, botY, seed);
  arena.revealed = 0;
  arenaStop();
  renderArena();
}

function arenaEvent() {
  if (!arena.log || arena.revealed === 0) return null;
  return duelTimeline(arena.log)[arena.revealed - 1];
}

function renderArena() {
  const log = arena.log;
  if (!log) return;
  const timeline = duelTimeline(log);
  const event = arenaEvent();
  const legIndex = event ? event.leg - 1 : 0;
  const seats = log.legs[legIndex].seats;
  const botA = registry.get(seats.A);
  const botB = registry.get(seats.B);

  $('arena-seed-label').textContent = log.seed;
  $('arena-hash').textContent = log.hash;
  $('arena-name-a').textContent = botA ? botLabel(botA) : seats.A;
  $('arena-name-b').textContent = botB ? botLabel(botB) : seats.B;
  $('arena-th-a').textContent = 'A · ' + (botA ? botA.name : seats.A);
  $('arena-th-b').textContent = 'B · ' + (botB ? botB.name : seats.B);

  const scoreA = event ? event.scoreAfter.A : 0;
  const scoreB = event ? event.scoreAfter.B : 0;
  const capA = event ? event.capacityAfter.A : 24;
  const capB = event ? event.capacityAfter.B : 24;
  $('arena-score-a').textContent = scoreA;
  $('arena-score-b').textContent = scoreB;
  $('arena-cap-a').textContent = capA;
  $('arena-cap-b').textContent = capB;
  $('arena-capbar-a').style.width = (capA / 24 * 100) + '%';
  $('arena-capbar-b').style.width = (capB / 24 * 100) + '%';
  $('arena-bid-a').textContent = event ? bidText(event.bids.A, event.refused.A) : '—';
  $('arena-bid-b').textContent = event ? bidText(event.bids.B, event.refused.B) : '—';
  $('arena-card-a').classList.toggle('is-winner', !!event && event.winnerSeat === 'A');
  $('arena-card-b').classList.toggle('is-winner', !!event && event.winnerSeat === 'B');

  if (event) {
    $('arena-order-kicker').textContent =
      'Order ' + (event.index + 1) + ' of ' + ORDERS_PER_DUEL + ' · Leg ' + event.leg +
      (event.leg === 2 ? ' · seats swapped' : '');
    $('arena-order-size').textContent = event.size + (event.size === 1 ? ' unit' : ' units');
    $('arena-order-ceiling').textContent = event.ceiling;
    $('arena-order-cost').textContent = event.cost;
    $('arena-order-winner').textContent = winnerName(log, event);
    $('arena-order-profit').textContent = event.winner ? '+' + event.profit : '0';
    $('arena-order-why').textContent = explainEvent(log, event);
  } else {
    const first = timeline[0];
    $('arena-order-kicker').textContent = 'Order 1 of ' + ORDERS_PER_DUEL + ' · Leg 1';
    $('arena-order-size').textContent = first.size + (first.size === 1 ? ' unit' : ' units');
    $('arena-order-ceiling').textContent = first.ceiling;
    $('arena-order-cost').textContent = first.cost;
    $('arena-order-winner').textContent = 'sealed bids…';
    $('arena-order-profit').textContent = '—';
    $('arena-order-why').textContent = 'Both bots bid in secret. Press Play to reveal the duel.';
  }

  const finished = arena.revealed >= timeline.length;
  if (finished) {
    const x = registry.get(log.bots.x);
    const y = registry.get(log.bots.y);
    const xName = x ? botLabel(x) : log.bots.x;
    const yName = y ? botLabel(y) : log.bots.y;
    $('arena-status').textContent = log.winner === null
      ? 'Draw · ' + log.totals[log.bots.x] + '–' + log.totals[log.bots.y]
      : (log.winner === log.bots.x ? xName : yName) + ' wins the duel · ' +
        log.totals[log.bots.x] + '–' + log.totals[log.bots.y];
  } else {
    $('arena-status').textContent =
      'Leg ' + (legIndex + 1) + ' of 2 · order ' +
      Math.min(ORDERS_PER_DUEL, (event ? event.index + 1 : 1)) + ' of ' + ORDERS_PER_DUEL;
  }

  $('arena-scrub').value = arena.revealed;
  $('arena-progress-label').textContent = arena.revealed + ' / 60 orders revealed';
  $('arena-play').textContent = arena.timer ? 'Pause' : (finished ? 'Replay' : 'Play');

  const rows = timeline.map((ev, i) => {
    const cls = i === arena.revealed - 1 ? 'is-current' : i >= arena.revealed ? 'is-future' : '';
    const revealed = i < arena.revealed;
    const winCls = ev.winnerSeat === 'A' ? 'win-a' : ev.winnerSeat === 'B' ? 'win-b' : '';
    return '<tr class="' + cls + '">' +
      '<td>' + ev.leg + '</td><td>' + (ev.index + 1) + '</td><td>' + ev.size + '</td>' +
      '<td>' + ev.ceiling + '</td><td>' + ev.cost + '</td>' +
      '<td class="' + (ev.refused.A ? 'refused' : '') + '">' + (revealed ? bidText(ev.bids.A, ev.refused.A) : '·') + '</td>' +
      '<td class="' + (ev.refused.B ? 'refused' : '') + '">' + (revealed ? bidText(ev.bids.B, ev.refused.B) : '·') + '</td>' +
      '<td class="' + winCls + '">' + (revealed ? winnerName(log, ev) : '·') + '</td>' +
      '<td>' + (revealed && ev.winner ? '+' + ev.profit : '·') + '</td>' +
      '<td>' + (revealed ? ev.scoreAfter.A + '–' + ev.scoreAfter.B : '·') + '</td>' +
      '<td>' + (revealed ? ev.capacityAfter.A + '–' + ev.capacityAfter.B : '·') + '</td></tr>';
  }).join('');
  $('arena-rows').innerHTML = rows;
  const current = $('arena-rows').querySelector('tr.is-current');
  if (current && !document.body.classList.contains('shot')) {
    current.scrollIntoView({ block: 'nearest' });
  }
}

// Why an order was won or lost, in one sentence naming both bids.
function explainEvent(log, event) {
  const nameA = winnerName(log, { winner: log.legs[event.leg - 1].seats.A });
  const nameB = winnerName(log, { winner: log.legs[event.leg - 1].seats.B });
  const a = bidText(event.bids.A, event.refused.A);
  const b = bidText(event.bids.B, event.refused.B);
  if (!event.winner) {
    return 'No valid bid (' + nameA + ': ' + a + ', ' + nameB + ': ' + b +
      '), so the order goes to nobody and no capacity is spent.';
  }
  const winner = event.winnerSeat === 'A' ? nameA : nameB;
  return winner + ' wins: ' + event.why + ' (' + nameA + ' bid ' + a + ', ' + nameB +
    ' bid ' + b + '), earns ' + event.bids[event.winnerSeat] + ' − ' + event.cost +
    ' = +' + event.profit + ' and spends ' + event.size + ' capacity.';
}

function arenaStop() {
  if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
}

function arenaPlayPause() {
  if (arena.timer) { arenaStop(); renderArena(); return; }
  if (arena.revealed >= 60) arena.revealed = 0;
  const delay = Number($('arena-speed').value) || 800;
  arena.timer = setInterval(() => {
    arena.revealed = Math.min(60, arena.revealed + 1);
    if (arena.revealed >= 60) arenaStop();
    renderArena();
  }, delay);
  renderArena();
}

$('arena-new').addEventListener('click', arenaNewDuel);
$('arena-play').addEventListener('click', arenaPlayPause);
$('arena-step').addEventListener('click', () => {
  arenaStop();
  arena.revealed = Math.min(60, arena.revealed + 1);
  renderArena();
});
$('arena-back').addEventListener('click', () => {
  arenaStop();
  arena.revealed = Math.max(0, arena.revealed - 1);
  renderArena();
});
$('arena-scrub').addEventListener('input', (e) => {
  arenaStop();
  arena.revealed = Number(e.target.value);
  renderArena();
});
$('arena-bot-x').addEventListener('change', arenaNewDuel);
$('arena-bot-y').addEventListener('change', arenaNewDuel);

// ---------------------------------------------------------------------------
// Replay: a finished duel from its seed (or an imported log), stepped
// through with the reason for every order.
// ---------------------------------------------------------------------------

const replay = { log: null, position: 1, timer: null };

function replayLoad(log) {
  replay.log = log;
  replay.position = 1;
  replayStop();
  renderReplay();
}

function replayFromSeed() {
  const botX = pickedBot('replay-bot-x');
  const botY = pickedBot('replay-bot-y');
  const seed = $('replay-seed').value.trim() || 'seed-5';
  replayLoad(runDuel(botX, botY, seed));
}

function renderReplay() {
  const log = replay.log;
  if (!log) return;
  const timeline = duelTimeline(log);
  const event = timeline[replay.position - 1];
  const seats = log.legs[event.leg - 1].seats;
  const botA = registry.get(seats.A);
  const botB = registry.get(seats.B);
  const nameA = botA ? botLabel(botA) : seats.A;
  const nameB = botB ? botLabel(botB) : seats.B;

  $('replay-seed-label').textContent = log.seed;
  $('replay-hash').textContent = log.hash;
  const xBot = registry.get(log.bots.x);
  const yBot = registry.get(log.bots.y);
  const xName = xBot ? botLabel(xBot) : log.bots.x;
  const yName = yBot ? botLabel(yBot) : log.bots.y;
  $('replay-result').textContent = log.winner === null
    ? 'Draw\n' + log.totals[log.bots.x] + '–' + log.totals[log.bots.y]
    : (log.winner === log.bots.x ? xName : yName) + ' wins\n' +
      log.totals[log.bots.x] + '–' + log.totals[log.bots.y];
  $('replay-result').style.whiteSpace = 'pre-line';

  $('replay-kicker').textContent =
    'Leg ' + event.leg + (event.leg === 2 ? ' · seats swapped' : '') +
    ' · order ' + (event.index + 1) + ' of ' + ORDERS_PER_DUEL;
  $('replay-title').textContent = event.winner
    ? winnerName(log, event) + ' takes order ' + (event.index + 1)
    : 'Order ' + (event.index + 1) + ' goes to nobody';
  $('replay-size').textContent = event.size + (event.size === 1 ? ' unit' : ' units');
  $('replay-ceiling').textContent = event.ceiling;
  $('replay-cost').textContent = event.cost;
  $('replay-bid-a-label').textContent = 'A · ' + nameA;
  $('replay-bid-b-label').textContent = 'B · ' + nameB;
  $('replay-bid-a').textContent = bidText(event.bids.A, event.refused.A);
  $('replay-bid-b').textContent = bidText(event.bids.B, event.refused.B);
  $('replay-profit').textContent = event.winner ? '+' + event.profit : '0';
  $('replay-why').textContent = explainEvent(log, event);
  $('replay-state').innerHTML =
    '<span>' + nameA + ' <span class="muted">score</span> ' + event.scoreAfter.A +
    ' · <span class="muted">capacity</span> ' + event.capacityAfter.A + '</span>' +
    '<span>' + nameB + ' <span class="muted">score</span> ' + event.scoreAfter.B +
    ' · <span class="muted">capacity</span> ' + event.capacityAfter.B + '</span>';

  $('replay-scrub').value = replay.position;
  $('replay-progress-label').textContent = 'order ' + replay.position + ' / 60';
  $('replay-play').textContent = replay.timer ? 'Pause' : 'Play';

  $('replay-rows').innerHTML = timeline.map((ev, i) => {
    const winCls = ev.winnerSeat === 'A' ? 'win-a' : ev.winnerSeat === 'B' ? 'win-b' : '';
    return '<tr class="' + (i === replay.position - 1 ? 'is-current' : '') + '">' +
      '<td>' + ev.leg + '</td><td>' + (ev.index + 1) + '</td><td>' + ev.size + '</td>' +
      '<td>' + ev.ceiling + '</td>' +
      '<td class="' + (ev.refused.A ? 'refused' : '') + '">' + bidText(ev.bids.A, ev.refused.A) + '</td>' +
      '<td class="' + (ev.refused.B ? 'refused' : '') + '">' + bidText(ev.bids.B, ev.refused.B) + '</td>' +
      '<td class="' + winCls + '">' + winnerName(log, ev) + '</td>' +
      '<td>' + (ev.winner ? '+' + ev.profit : '0') + '</td></tr>';
  }).join('');
  const current = $('replay-rows').querySelector('tr.is-current');
  if (current && !document.body.classList.contains('shot')) {
    current.scrollIntoView({ block: 'nearest' });
  }
}

function replayStop() {
  if (replay.timer) { clearInterval(replay.timer); replay.timer = null; }
}

$('replay-load').addEventListener('click', replayFromSeed);
$('replay-step').addEventListener('click', () => {
  replayStop();
  replay.position = Math.min(60, replay.position + 1);
  renderReplay();
});
$('replay-back').addEventListener('click', () => {
  replayStop();
  replay.position = Math.max(1, replay.position - 1);
  renderReplay();
});
$('replay-scrub').addEventListener('input', (e) => {
  replayStop();
  replay.position = Number(e.target.value);
  renderReplay();
});
$('replay-play').addEventListener('click', () => {
  if (replay.timer) { replayStop(); renderReplay(); return; }
  if (replay.position >= 60) replay.position = 1;
  replay.timer = setInterval(() => {
    replay.position = Math.min(60, replay.position + 1);
    if (replay.position >= 60) replayStop();
    renderReplay();
  }, 700);
  renderReplay();
});

// ---------------------------------------------------------------------------
// Leaderboard: round-robin of the built-in bots.
// ---------------------------------------------------------------------------

function renderLeague() {
  const builtIns = registry.list().filter((bot) => bot.version !== 'custom');
  const { rows, meetings, seeds } = runRoundRobin(builtIns);
  const form = new Map(builtIns.map((bot) => [bot.id, []]));
  for (const log of meetings) {
    form.get(log.bots.x).push(log.winner === null ? 'd' : log.winner === log.bots.x ? 'w' : 'l');
    form.get(log.bots.y).push(log.winner === null ? 'd' : log.winner === log.bots.y ? 'w' : 'l');
  }
  $('league-rows').innerHTML = rows.map((row) => {
    const pips = form.get(row.bot.id).slice(-12)
      .map((r) => '<span class="pip pip-' + r + '"></span>').join('');
    return '<tr class="' + (row.rank === 1 ? 'rank-1' : '') + '">' +
      '<td>' + row.rank + '</td>' +
      '<td class="bot-name">' + botLabel(row.bot) + '</td>' +
      '<td>' + row.played + '</td><td>' + row.wins + '</td><td>' + row.draws + '</td><td>' + row.losses + '</td>' +
      '<td class="points">' + row.points + '</td>' +
      '<td>' + row.averageScore.toFixed(1) + '</td>' +
      '<td>' + (row.scoreDiff >= 0 ? '+' : '') + row.scoreDiff + '</td>' +
      '<td><span class="form-pips">' + pips + '</span></td></tr>';
  }).join('');
  $('league-note').textContent =
    meetings.length + ' duels on seeds ' + seeds.join(', ') +
    '. Every duel plays its 30 orders twice with seats swapped and 24 fresh capacity per leg, ' +
    'so tie priority (seat A) is shared. The table is deterministic: re-running it changes nothing.';
}
$('league-run').addEventListener('click', renderLeague);

// ---------------------------------------------------------------------------
// Compare: version X vs version Y against the same three opponents.
// ---------------------------------------------------------------------------

function renderCompare() {
  const botX = pickedBot('compare-bot-x');
  const botY = pickedBot('compare-bot-y');
  const opponents = registry.list()
    .filter((bot) => bot.id !== botX.id && bot.id !== botY.id)
    .slice(0, 3);
  const result = compareVersions(botX, botY, opponents);

  $('compare-name-x').textContent = botLabel(botX);
  $('compare-name-y').textContent = botLabel(botY);
  $('compare-total-x').textContent = result.totalX;
  $('compare-total-y').textContent = result.totalY;
  $('compare-record-x').textContent =
    result.winsX + ' wins · ' + result.drawsX + ' draws · ' +
    (result.duels - result.winsX - result.drawsX) + ' losses in ' + result.duels + ' duels';
  $('compare-record-y').textContent =
    result.winsY + ' wins · ' + result.drawsY + ' draws · ' +
    (result.duels - result.winsY - result.drawsY) + ' losses in ' + result.duels + ' duels';
  $('compare-diff').textContent = (result.diff >= 0 ? '+' : '') + result.diff;
  $('compare-verdict').textContent = result.diff > 0
    ? botLabel(botY) + ' outscores ' + botLabel(botX) + ' on identical tasks.'
    : result.diff < 0
      ? botLabel(botX) + ' still outscores ' + botLabel(botY) + ' on identical tasks.'
      : 'Dead level on identical tasks.';
  $('compare-th-x').textContent = botLabel(botX);
  $('compare-th-y').textContent = botLabel(botY);

  const outcomeText = (o) => o.kind === 'won' ? 'won +' + o.profit + ' (bid ' + o.bid + ')'
    : o.kind === 'lost' ? 'lost (bid ' + (o.bid === null ? 'pass' : o.bid) + ')'
    : 'nobody (bid ' + (o.bid === null ? 'pass' : o.bid) + ')';
  $('compare-rows').innerHTML = result.changedOrders.slice(0, 40).map((change) => {
    const opponent = registry.get(change.opponentId);
    return '<tr><td>' + (opponent ? botLabel(opponent) : change.opponentId) + '</td>' +
      '<td class="mono">' + change.seed + '</td><td>' + change.leg + '</td>' +
      '<td>' + (change.orderIndex + 1) + '</td><td>' + change.size + '</td><td>' + change.ceiling + '</td>' +
      '<td>' + outcomeText(change.x) + '</td><td>' + outcomeText(change.y) + '</td>' +
      '<td class="' + (change.swing > 0 ? 'swing-pos' : change.swing < 0 ? 'swing-neg' : '') + '">' +
      (change.swing >= 0 ? '+' : '') + change.swing + '</td></tr>';
  }).join('') || '<tr><td colspan="9">No order changed: the versions play identically on these seeds.</td></tr>';
  $('compare-note').textContent =
    'Opponents: ' + opponents.map(botLabel).join(', ') + '. Seeds: ' + result.seeds.join(', ') +
    '. ' + result.changedOrders.length + ' orders changed outcome between the versions' +
    (result.changedOrders.length > 40 ? ' (largest swings first, top 40 shown)' : '') + '.';
}
$('compare-run').addEventListener('click', renderCompare);
$('compare-bot-x').addEventListener('change', renderCompare);
$('compare-bot-y').addEventListener('change', renderCompare);

// ---------------------------------------------------------------------------
// Developer: custom bots and duel-log export/import.
// ---------------------------------------------------------------------------

function renderBotList() {
  $('dev-bot-list').innerHTML = registry.list().map((bot) =>
    '<li><strong>' + botLabel(bot) + '</strong> <span class="mono">(' + bot.id + ')</span> — ' +
    bot.blurb + '</li>').join('');
}

$('dev-register').addEventListener('click', () => {
  const status = $('dev-register-status');
  try {
    const bot = compileCustomBot({
      id: $('dev-bot-id').value,
      name: $('dev-bot-name').value,
      source: $('dev-bot-source').value,
    });
    registry.register(bot);
    fillPickers();
    renderBotList();
    status.textContent = botLabel(bot) + ' registered — pick it in Arena, Replay or Compare.';
    status.classList.remove('is-error');
  } catch (err) {
    status.textContent = err.message;
    status.classList.add('is-error');
  }
});

function setLogStatus(text, isError = false) {
  const status = $('dev-log-status');
  status.textContent = text;
  status.classList.toggle('is-error', isError);
}

$('dev-export').addEventListener('click', () => {
  if (!arena.log) { setLogStatus('Run a duel in the Arena first.', true); return; }
  $('dev-log').value = exportDuelLog(arena.log);
  setLogStatus('Exported duel ' + arena.log.hash + ' (seed ' + arena.log.seed + ').');
});

$('dev-download').addEventListener('click', () => {
  const text = $('dev-log').value.trim();
  if (!text) { setLogStatus('Export a duel first, then download it.', true); return; }
  const blob = new Blob([text], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'botarena-duel-' + (arena.log ? arena.log.hash : 'log') + '.json';
  link.click();
  URL.revokeObjectURL(link.href);
});

function importLogText(text) {
  const log = importDuelLog(text);
  replayLoad(log);
  showScreen('replay');
  setLogStatus('Imported and verified: hash ' + log.hash + ' matches the log content.');
}

$('dev-import').addEventListener('click', () => {
  try {
    importLogText($('dev-log').value);
  } catch (err) {
    setLogStatus(err.message, true);
  }
});

$('dev-import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    importLogText(await file.text());
  } catch (err) {
    setLogStatus(err.message, true);
  }
  e.target.value = '';
});

// ---------------------------------------------------------------------------
// Boot, including screenshot mode.
// ---------------------------------------------------------------------------

function boot() {
  fillPickers(false);
  $('arena-bot-x').value = 'endspurt';
  $('arena-bot-y').value = 'taktik-v2';
  $('replay-bot-x').value = 'endspurt';
  $('replay-bot-y').value = 'taktik-v2';
  $('compare-bot-x').value = 'taktik-v1';
  $('compare-bot-y').value = 'taktik-v2';

  const shot = params.get('shot');
  const seed = params.get('seed');
  if (seed) {
    $('arena-seed').value = seed;
    $('replay-seed').value = seed;
  }

  arenaNewDuel();
  replayFromSeed();
  renderLeague();
  renderCompare();
  renderBotList();

  if (shot) {
    document.body.classList.add('shot');
    if (shot === 'arena') {
      showScreen('arena');
      // Mid leg 1, on a contested order: both bids valid, winner visible.
      const timeline = duelTimeline(arena.log);
      const at = timeline.findIndex((ev, i) => i >= 13 && ev.valid.A && ev.valid.B);
      arena.revealed = at >= 0 ? at + 1 : 18;
      renderArena();
    } else if (shot === 'replay') {
      showScreen('replay');
      const timeline = duelTimeline(replay.log);
      const at = timeline.findIndex((ev, i) => i >= 8 && ev.valid.A && ev.valid.B);
      replay.position = at >= 0 ? at + 1 : 14;
      renderReplay();
    } else if (shot === 'league') {
      showScreen('league');
    } else if (shot === 'compare') {
      showScreen('compare');
    }
  }
}

boot();
