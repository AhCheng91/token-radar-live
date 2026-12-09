// The entry's own gate report: the seven rules the scorer applies, checked from
// inside the build so the log says what passed instead of asking for trust.
import type { BoardRow, Snapshot } from './model.ts';

const MIN_ROWS = 100;
const MAX_ROWS = 4_000;
const MIN_STEPS = 3;
const MAX_STEPS = 12;
const MIN_STEP_CHARS = 20;
const MAX_STEP_CHARS = 600;
const DOSSIER_LIMIT_BYTES = 1_572_864;

/** Render the first failed check as the gate's single line. */
function failed(check: string, detail: string): string {
  return `gate fail: ${check}: ${detail}`;
}

/** An implied value is a positive whole number of dollars. */
function isPositiveWhole(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/** Return the first problem with one row's farm plan, or null when it is sound. */
function stepProblem(row: BoardRow): string | null {
  const steps = row.farm_steps;
  if (!Array.isArray(steps)) return `${row.slug} has no farm steps array`;
  if (steps.length < MIN_STEPS || steps.length > MAX_STEPS) {
    return `${row.slug} has ${steps.length} farm steps, not ${MIN_STEPS}..${MAX_STEPS}`;
  }
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (typeof step !== 'string') return `${row.slug} step ${i + 1} is not text`;
    if (step.length < MIN_STEP_CHARS || step.length > MAX_STEP_CHARS) {
      return `${row.slug} step ${i + 1} is ${step.length} characters, not ${MIN_STEP_CHARS}..${MAX_STEP_CHARS}`;
    }
  }
  return null;
}

/**
 * Check a finished board and dossier against the gate, in order, and return one
 * line: either the first failure or "gate ok" with the row, watchlist and byte counts.
 */
export function gateReport(board: BoardRow[], snapshot: Snapshot, dossierBytes: number): string {
  const count = board.length;
  if (count < MIN_ROWS || count > MAX_ROWS) {
    return failed('rows', `${count} is outside ${MIN_ROWS}..${MAX_ROWS}`);
  }

  const ranks = new Set<number>();
  for (const row of board) {
    if (!Number.isInteger(row.rank) || row.rank < 1 || row.rank > count) {
      return failed('ranks', `rank ${row.rank} is outside 1..${count}`);
    }
    if (ranks.has(row.rank)) return failed('ranks', `rank ${row.rank} appears more than once`);
    ranks.add(row.rank);
  }

  const ordered = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < ordered.length; i++) {
    const before = ordered[i - 1]!;
    const here = ordered[i]!;
    if (here.implied_value_usd > before.implied_value_usd) {
      return failed('order', `rank ${here.rank} is worth more than rank ${before.rank}`);
    }
  }

  const present = new Set(board.map((row) => row.slug));
  const missing = snapshot.watchlist.filter((slug) => !present.has(slug));
  if (missing.length > 0) {
    return failed('watchlist', `${missing.length} slug(s) missing, first ${missing[0]}`);
  }

  for (const row of board) {
    const problem = stepProblem(row);
    if (problem !== null) return failed('farm steps', problem);
  }

  for (const row of board) {
    if (!isPositiveWhole(row.implied_value_usd)) {
      return failed('values', `${row.slug} has implied value ${row.implied_value_usd}`);
    }
  }

  if (dossierBytes > DOSSIER_LIMIT_BYTES) {
    return failed('dossier', `${dossierBytes} bytes is over ${DOSSIER_LIMIT_BYTES}`);
  }

  const covered = snapshot.watchlist.filter((slug) => present.has(slug)).length;
  return (
    `gate ok: rows=${count} watchlist=${covered} bytes=${dossierBytes}; ` +
    'rows ok, ranks ok, order ok, watchlist ok, farm steps ok, values ok, dossier ok'
  );
}
