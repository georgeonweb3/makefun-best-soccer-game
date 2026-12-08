// Lagos Cage Kings — hand-in program. It stages the playable game and its
// screenshots into the output folder, then asks the vendored make.fun
// library to describe them in dossier.json. The caps below mirror the
// gate's published limits, so the dossier rebuilt by the grader from these
// files matches the local one byte for byte.
//
// Local rehearsal: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

// The grader mounts a writable /output; a local run points the environment
// variable at a scratch folder instead. Either way the staged tree is the
// same: game/ and screenshots/ copied verbatim, dossier.json beside them.
function outputDir(): string {
  const requested = process.env.MAKEFUN_OUTPUT_DIR?.trim();
  return requested && requested.length > 0 ? requested : '/output';
}

const out = outputDir();
mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

try {
  const dossierText = buildDossier(out, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  });
  writeFileSync(join(out, 'dossier.json'), dossierText);
  const shotCount = existsSync(join(out, 'screenshots')) ? 'with screenshots' : 'without screenshots';
  console.log(`cage-kings: staged game ${shotCount}, dossier ${dossierText.length} chars -> ${out}`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`cage-kings: dossier refused: ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
