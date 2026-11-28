// Token Radar — entry point.
//
// What this program does, in order:
//   1. Loads the sealed DefiLlama snapshot (from /input, or from the --input argument).
//   2. Scores every pre-token protocol with the radar-2 model in lib/model.ts and
//      sanity-checks the resulting board before anything is written.
//   3. Emits board.json (the ranked board) and data.js (the dashboard's dataset).
//   4. Copies dashboard/ and screenshots/ into the output directory.
//   5. Writes dossier.json last, through the vendored make.fun board library,
//      because the scorer rebuilds that file from the finished output and
//      compares bytes — it has to describe the output exactly as it stands.
//
// Run it outside the grader's container like this:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoDir = fileURLToPath(new URL('.', import.meta.url));

// The scorer's caps, mirrored from the kit's reference gate: the dossier call
// below is told the same limits the scorer enforces.
const DOSSIER_TEXT_MAX_BYTES = 65_536;
const DOSSIER_SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DOSSIER_DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const SCREENSHOT_NAME_OK = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Reads `--name value` or `--name=value` from argv, else returns the fallback. */
function readArg(name: string, fallback: string): string {
  const flag = `--${name}`;
  const at = process.argv.indexOf(flag);
  if (at !== -1 && process.argv[at + 1] !== undefined) return process.argv[at + 1]!;
  const inline = process.argv.find((a) => a.startsWith(`${flag}=`));
  return inline === undefined ? fallback : inline.slice(flag.length + 1);
}

/** Fails the run with a message on stderr and a stable exit code. */
function die(code: number, message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

// --- Locate and load the snapshot ------------------------------------------------

const inputArg = readArg('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  die(2, `no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input`);
}
const outputDir = readArg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const problem = boardIssue(board, snapshot);
if (problem !== null) die(1, `the model wrote a board the gate refuses: ${problem}`);

// --- Write the board and the dashboard dataset ------------------------------------

mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'board.json'), JSON.stringify({ rows: board }) + '\n');
writeFileSync(join(outputDir, 'data.js'), dataScript(radar));

/**
 * Copies the regular files of one directory into another, skipping dotfiles.
 * Returns the names copied, in directory order.
 */
function copyDirContents(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) return [];
  mkdirSync(toDir, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(fromDir)) {
    if (name.startsWith('.')) continue;
    const source = join(fromDir, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(toDir, name));
    copied.push(name);
  }
  return copied;
}

copyDirContents(join(repoDir, 'dashboard'), join(outputDir, 'dashboard'));
const shotNames = copyDirContents(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'));
if (shotNames.length < 3) {
  die(1, `screenshots/ holds ${shotNames.length} image(s): hand in 3 — the board, a detail view and a filtered view`);
}
for (const name of shotNames) {
  if (!SCREENSHOT_NAME_OK.test(name)) {
    die(1, `screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
  }
}

// --- The dossier goes last, over the finished output -------------------------------

writeFileSync(
  join(outputDir, 'dossier.json'),
  buildDossier(outputDir, {
    text_max_bytes: DOSSIER_TEXT_MAX_BYTES,
    screenshots: DOSSIER_SCREENSHOT_CAPS,
    dashboard: DOSSIER_DASHBOARD_CAPS,
  }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ` +
    `${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote board.json, data.js, dashboard/, screenshots/ (${shotNames.length} images) and dossier.json under ${outputDir}\n`,
);
