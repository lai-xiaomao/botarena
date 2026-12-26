# BotArena

[![make.fun bounty](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/lai-xiaomao/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/lai-xiaomao/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

A complete, playable browser app in which autonomous bot strategies compete
in replayable sealed-bid duels over delivery orders. Built for the make.fun
bounty "Build BotArena: a replayable duel arena for autonomous bots".

Everything is static files with no build step and no network requests: the
duel engine, the bots, the league and the version comparison all run in the
page, deterministically.

## How to open it

Serve the `game/` folder with any static HTTP server and open it in desktop
Chrome (ES modules do not load from a double-clicked file):

```sh
node serve.ts          # then open http://localhost:8080
# or: python3 -m http.server -d game 8080
```

## The duel

- A duel is exactly **30 delivery orders**. Each order needs **1–5 capacity
  units** and pays at most **8–28 points** (its price ceiling).
- Each bot starts each playing with **24 capacity units**.
- On every order both bots see the order size, the price ceiling and their
  own remaining capacity, and submit one hidden integer bid, or pass.
- A bid is valid only if it is **above the bot's cost (3 points per unit)**,
  **not above the ceiling**, and the bot has **enough capacity** left.
- The **lowest valid bid wins**; on equal bids **seat A has fixed priority**
  (shown on screen). The winner spends the capacity and earns
  **bid − cost**. An order with no valid bid goes to nobody.
- The same order sequence is played **twice with the seats swapped**, each
  playing starting from 24 capacity. Higher total wins; equal totals draw.

**Determinism:** the same seed and the same two bots always produce exactly
the same duel log. The log carries a short hash of itself, shown in large
type on the Arena and Replay screens, and an imported log is verified
against its hash.

## Screens

1. **Arena** — pick bot X, bot Y and a seed; play, pause, step forward/back
   or scrub through all 60 orders (two legs). Both bids, the winner,
   capacity left and running score are visible at every step, with a
   sentence explaining why the order was won or lost.
2. **Replay** — open any finished duel from its seed and step through every
   order; the seed and duel-log hash are set large, and each order explains
   itself.
3. **Leaderboard** — round-robin of all built-in bots: every pair meets on
   six seeds, each duel covering both seat orders, with wins/draws/losses,
   league points (3/1/0), average score and recent form.
4. **Compare** — bot version X vs version Y against the same three
   opponents on the same five seeds, in the same seats: total difference,
   records, and the exact orders where the result changed, largest swings
   first.
5. **Developer** — the bot interface, a custom-bot editor that registers
   your bot into every screen, and JSON export/import of a full duel log.

## Built-in bots

| Bot | Strategy |
| --- | --- |
| Sprint v1.0 | Bids cost + 1 on everything it can carry; wins volume, earns a point at a time |
| Marge v1.0 | Bids for margin (~1.2 points/unit), passes on thin orders |
| Taktik v1.0 | Adapts margin to remaining capacity and orders left (first version) |
| Taktik v2.0 | Tuned adaptation: expected demand, endgame spending, size shading |
| Sparfuchs v1.0 | Guards capacity; only rich margins, prefers small orders |
| Endspurt v1.0 | Patient early, hungry late; saves capacity for the run-in |
| Zufall-fix v1.0 | Seeded pseudo-random margins, passes ~1 order in 6; still deterministic |

## The bot interface

A bot is a JavaScript object with a `bid(state)` function. It receives the
visible state and returns one hidden integer bid, or `null` to pass:

```js
export const myBot = {
  id: 'my-bot',
  name: 'My Bot',
  version: '1.0',
  bid(state) {
    // state: { orderIndex, ordersTotal, ordersLeft, size, ceiling, cost,
    //          capacity, score, seat, history, random }
    if (state.size > state.capacity) return null; // pass
    const bid = state.cost + 2;                    // margin of 2
    return bid <= state.ceiling ? bid : null;
  },
};
```

- `size`, `ceiling`, `cost` describe the order; `capacity` and `score` are
  your own; `seat` is `'A'` or `'B'` (seat A wins equal bids);
  `history` holds the revealed events of this leg so far.
- Use `state.random()` for randomness: it is seeded from the duel seed,
  your bot id, the leg and the order, so replays match exactly. Never use
  `Math.random()` or the clock.
- Invalid bids (non-integer, at/below cost, above ceiling, oversize for
  your capacity) are refused and count as no bid; the screens show why.

### How to add a bot

- **In the app:** Developer screen → write the body of `bid(state)`, give
  it an id and name, click *Register bot*, then pick it in Arena, Replay
  or Compare.
- **In the source:** add your bot object to `game/src/bots.js`, include it
  in `BUILT_IN_BOTS`, and it appears in every picker and the leaderboard.

## Duel-log export / import

The Developer screen exports the current Arena duel as JSON
(`format: "botarena-duel/1"`): seed, bots, orders, both legs with every
bid and verdict, totals, winner and hash. Importing a log verifies the
hash against the content and opens it in the Replay screen; a tampered log
is rejected.

## Repository layout

```
game/index.html      the app page (five screens)
game/styles.css      arena styling
game/src/engine.js   deterministic duel engine: orders, bids, legs, log, hash
game/src/bots.js     built-in bots, registry, custom-bot compiler
game/src/league.js   round-robin leaderboard and version comparison
game/src/app.js      screen wiring, playback, export/import
main.ts              entry program: copies game/ + screenshots/ to /output,
                     writes dossier.json via vendor/makefun-game.ts
vendor/              make.fun's dossier library, unchanged from the kit
screenshots/         1-arena, 2-replay, 3-leaderboard, 4-compare (1280×800)
shots.json           the ?shot= URLs the screenshots were rendered from
tests/               engine tests (node --test "tests/*.test.mjs")
serve.ts             tiny static server for local play
```

## Tests

```sh
node --test "tests/*.test.mjs"
```

Covers order generation bounds, byte-identical determinism, bid validity,
scoring and capacity accounting, seat priority and swapping, draws,
no-valid-bid orders, log export/import with hash verification, leaderboard
arithmetic, version-comparison accounting, and custom bots.

## License

MIT — see `LICENSE`.
