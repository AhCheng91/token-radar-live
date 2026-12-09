// token-radar-01 entry point (Node 22, standard library only).
//
// Read the sealed snapshot (default /input/snapshot.json, or whatever --input names), score it with
// lib/model.ts, then publish into the output directory: board.json, data.js for the static dashboard,
// copies of dashboard/ and screenshots/, and finally dossier.json from vendor/makefun-board.ts.
//
// The grader mounts a read-only /bot and a writable /output; outside it, MAKEFUN_OUTPUT_DIR stands in:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { gateReport } from './lib/selfcheck.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

// Limits from the scorer's reference gate. The text cap controls how much source the dossier keeps;
// the screenshot and dashboard caps only reject. 400 files and 4 MiB are the dashboard's ceilings.
const DOSSIER_TEXT_CAP = 65_536;
const SCREENSHOT_CAP = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAP = { max_files: 400, max_bytes: 4_194_304 };
const SAFE_IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Read --name value or --name=value from the arguments, else return the fallback. */
function flag(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === `--${name}`) {
      const next = args[i + 1];
      if (next !== undefined) return next;
    } else if (arg.startsWith(`--${name}=`)) {
      return arg.slice(name.length + 3);
    }
  }
  return fallback;
}

function inputPath(): string {
  const given = flag('input', '/input');
  return given.endsWith('.json') ? given : join(given, 'snapshot.json');
}

function outputPath(): string {
  return flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
}

/** Copy the regular, non-dot files of one directory into another; return their names. */
function copyVisibleFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const source = join(from, name);
    if (!statSync(source).isFile()) continue;
    copyFileSync(source, join(to, name));
    copied.push(name);
  }
  return copied;
}

function stop(message: string, code: number): never {
  process.stderr.write(message);
  process.exit(code);
}

const inputFile = inputPath();
if (!existsSync(inputFile)) {
  stop(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`, 2);
}

const outputDir = outputPath();
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);

const boardProblem = boardIssue(board, snapshot);
if (boardProblem !== null) {
  stop(`token radar: the model wrote a board the gate refuses: ${boardProblem}\n`, 1);
}

mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outputDir, 'data.js'), dataScript(radar));

copyVisibleFiles(join(repoRoot, 'dashboard'), join(outputDir, 'dashboard'));
const screenshots = copyVisibleFiles(join(repoRoot, 'screenshots'), join(outputDir, 'screenshots'));
if (screenshots.length < 3) {
  stop(`token radar: screenshots/ holds ${screenshots.length} image${screenshots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`, 1);
}
for (const name of screenshots) {
  if (!SAFE_IMAGE_NAME.test(name)) {
    stop(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`, 1);
  }
}

// Dossier last: the scorer rebuilds it from this same output directory and compares the bytes.
const dossierFile = join(outputDir, 'dossier.json');
writeFileSync(
  dossierFile,
  buildDossier(outputDir, { text_max_bytes: DOSSIER_TEXT_CAP, screenshots: SCREENSHOT_CAP, dashboard: DASHBOARD_CAP }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} ranked (${radar.accounting.early} early), ${radar.accounting.trading} priced comps, ${radar.accounting.token_no_cap} token records without a cap and ${radar.accounting.set_aside} set aside\n` +
    `token radar: wrote ${join(outputDir, 'board.json')}, ${join(outputDir, 'data.js')}, ${join(outputDir, 'dashboard')} (3 files), ${join(outputDir, 'screenshots')} (${screenshots.length} images) and ${dossierFile}\n`,
);
process.stdout.write(`${gateReport(board, snapshot, statSync(dossierFile).size)}\n`);
