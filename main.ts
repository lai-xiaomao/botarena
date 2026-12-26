// BotArena entry program (Node 22, standard library only).
//
// The app is the static site under game/ (game/index.html plus its ES
// modules and stylesheet: no build step, no network request). This program
// hands it in: it copies game/ and screenshots/ from beside this file to
// /output and writes /output/dossier.json with the vendored make.fun
// library (vendor/makefun-game.ts, byte for byte the kit's), exactly as
// the kit's starter does.
//
// Run it locally with:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Serve the app with:   node serve.ts   then open http://localhost:8080

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

// The scorer's caps for this competition, as the kit's starter sets them:
// dossier text capped at 160 KiB, at most 4 screenshots of 256 KiB, and
// game/ held to 993 entries, 48 MiB and 1000-byte paths.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('BotArena: wrote game/, screenshots/ and dossier.json to ' + out);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error('BotArena: buildDossier refused this entry: ' + err.message);
  process.exitCode = 1;
}
