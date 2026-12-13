import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnapshot, partition } from './lib/snapshot.ts';
import { buildBoard, reconcile } from './lib/board.ts';
import { buildDossier } from './vendor/makefun-board.ts';

function argsOf(argv: string[]): { input: string; priorHash: string | null; skipScreens: boolean } {
  let input = '/input', priorHash: string | null = null, skipScreens = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input') input = argv[++i] ?? '';
    else if (argv[i] === '--prior-hash') priorHash = argv[++i] ?? null;
    else if (argv[i] === '--skip-screens') skipScreens = true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return { input, priorHash, skipScreens };
}

function main(): void {
  const options = argsOf(process.argv.slice(2));
  const givenInput = resolve(options.input);
  const snapshotPath = existsSync(givenInput) && statSync(givenInput).isDirectory()
    ? join(givenInput, 'snapshot.json') : givenInput;
  if (!existsSync(snapshotPath)) throw new Error(`missing snapshot: ${snapshotPath}`);
  const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
  const part = partition(snapshot);
  const { rows, radar } = buildBoard(snapshot, part);

  const out = resolve(process.env.MAKEFUN_OUTPUT_DIR || '/output');
  mkdirSync(out, { recursive: true });
  const boardPath = join(out, 'board.json');
  const boardRows = rows.map((r) => ({ ...r, implied_value_usd:r.impliedUsd, farm_steps:r.plan.steps.map(s=>s.text) }));
  const boardBytes = Buffer.from(JSON.stringify({ rows: boardRows }, null, 2) + '\n');
  writeFileSync(boardPath, boardBytes);
  const ownHash = createHash('sha256').update(boardBytes).digest('hex');
  writeFileSync(join(out, 'board.sha256'), `${ownHash}\n`);

  const root = fileURLToPath(new URL('.', import.meta.url));
  const assets = (name: string) => {
    const dest = join(out, name), source = join(root, name);
    rmSync(dest, { recursive: true, force: true });
    if (options.skipScreens && name === 'screenshots') mkdirSync(dest, { recursive: true });
    else if (existsSync(source)) cpSync(source, dest, { recursive: true });
    else mkdirSync(dest, { recursive: true });
  };
  assets('dashboard'); assets('screenshots');

  let dossierBytes = 0;
  if (!options.skipScreens) {
    const dossier = buildDossier(out, { text_max_bytes:65_536, screenshots:{max:4,max_bytes:524_288}, dashboard:{max_files:400,max_bytes:4_194_304} });
    dossierBytes = dossier.byteLength;
    writeFileSync(join(out,'dossier.json'), dossier);
  } else {
    // The dossier builder correctly refuses an empty screenshot set, so this development mode
    // leaves the screenshot-dependent dossier out until page captures are available.
    rmSync(join(out,'dossier.json'), { force: true });
  }

  radar.checks = reconcile(rows, part, snapshot, join(out,'dashboard'), dossierBytes, ownHash, options.priorHash);
  const checks = options.skipScreens ? radar.checks.filter(c=>c.key!=='dossier') : radar.checks;
  const containsData = (dir: string): boolean => readdirSync(dir, { withFileTypes: true }).some(e => e.name === 'data.js' || (e.isDirectory() && containsData(join(dir, e.name))));
  const writtenBytes = existsSync(join(out,'dossier.json')) ? statSync(join(out,'dossier.json')).size : 0;
  checks.push({ key:'data-location', label:'data.js sits outside dashboard/', ok:!containsData(join(out,'dashboard')), detail:'root data only', short:'data.js outside dashboard/' });
  checks.push({ key:'dossier-cap', label:`dossier fits the 1.5 MB cap: ${writtenBytes}`, ok:writtenBytes<=1_500_000, detail:`${writtenBytes} bytes written`, short:'dossier under 1.5 MB' });
  radar.checks = checks;
  writeFileSync(join(out,'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);
  writeFileSync(join(out,'favicon.ico'), Buffer.from([
    0,0,1,0,1,0, 1,1,0,0,1,0,32,0,40,0,0,0,22,0,0,0,
    40,0,0,0,1,0,0,0,2,0,0,0,1,0,32,0,0,0,0,0,4,0,0,0,
    0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,
  ]));

  const minSteps = rows.every(r=>r.plan.steps.length>=3&&r.plan.steps.length<=12&&r.plan.steps.every(s=>s.text.trim().length>=20&&s.text.trim().length<=600));
  const validRanks = rows.length>=100&&rows.length<=4000&&new Set(rows.map(r=>r.rank)).size===rows.length&&rows.every(r=>r.rank>=1&&r.rank<=rows.length);
  const monotonic = rows.every((r,i)=>i===0||rows[i-1].impliedUsd>=r.impliedUsd);
  const covered = part.watchlist.every(p=>rows.some(r=>r.slug===p.slug));
  const gate = validRanks&&monotonic&&covered&&minSteps;
  for (const check of checks) console.log(`${check.ok?'ok':'FAIL'} ${check.label}: ${check.detail}`);
  console.log(`counts: ${part.counts.protocols} protocols / ${part.counts.priced} priced / ${part.counts.noCapToken} no-cap records / ${part.counts.setAside} set aside / ${part.counts.ranked} ranked / ${part.counts.watchlist} watchlist / ${part.counts.belowFloor} below floor`);
  console.log(`curve: a=${radar.model.curve.a.toFixed(4)} b=${radar.model.curve.b.toFixed(4)}`);
  console.log(`walk-forward: median multiple=${radar.model.walk.medianMultiple.toFixed(2)} cov50=${(radar.model.walk.cov50*100).toFixed(1)}% cov80=${(radar.model.walk.cov80*100).toFixed(1)}%`);
  const foldAuc = radar.model.odds.folds.reduce((s,f)=>s+f.auc,0)/radar.model.odds.folds.length;
  const foldBrier = radar.model.odds.folds.reduce((s,f)=>s+f.brier,0)/radar.model.odds.folds.length;
  console.log(`odds: base=${radar.model.odds.base.toFixed(3)} Brier=${radar.model.odds.brier.toFixed(4)} AUC=${radar.model.odds.auc.toFixed(4)} 5-fold Brier=${foldBrier.toFixed(4)} AUC=${foldAuc.toFixed(4)} base Brier=${radar.model.odds.brierBase.toFixed(4)}`);
  console.log(`FARM ${radar.counts.farm} / THIN ${radar.counts.thin} / SKIP ${radar.counts.skip}`);
  if (!gate || checks.some(c=>!c.ok) || radar.counts.farm+radar.counts.thin+radar.counts.skip!==rows.length || foldAuc<0.68 || foldBrier>=radar.model.odds.brierBase) process.exitCode=1;
}

try { main(); } catch (error) { console.error((error as Error).message); process.exitCode=1; }
