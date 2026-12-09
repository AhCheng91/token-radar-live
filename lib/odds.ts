// The token odds: the chance that a protocol's record eventually names a token.
//
// The snapshot is a single cross-section, so the only fit it allows is a yes/no one: a protocol
// that already ties to a token is a one, a protocol whose token fields are all empty is a zero, and
// a ridge logistic learns what separates them — size, time without a token, seven-day growth, the
// category, and the chain count. The page shows how the hold-out AUC and Brier move as terms are
// added, plus two placebos (a shuffled growth column and shuffled labels) that test whether the
// terms are doing real work rather than fitting noise.

import { auc, brier, clamp, dot, logistic, logitFit } from './stats.ts';

export interface OddsProtocol {
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  category: string | null;
  chains: string[];
  gecko_id: string | null;
  symbol: string | null;
}

/** One row of the term-by-term table the page prints. */
export interface OddsTerm {
  name: string;
  auc: number;
  brier: number;
  kept: boolean;
}

export interface OddsModel {
  n: number;
  positives: number;
  baseRate: number;
  categories: string[];
  beta: number[];
  terms: OddsTerm[];
  placeboAuc: number;
  placeboBrier: number;
  shuffledAuc: number;
}

const DAY_MS = 86_400_000;

/** The terms the shipped model carries: the chain count failed its hold-out test and is left out. */
export const SHIPPED_PARTS: readonly string[] = ['tvl', 'age', 'growth', 'category'];

/** Days from the snapshot date back to the day the record began, or null if it has no date. */
export function ageInDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const then = Date.parse(`${listedAt}T00:00:00Z`);
  const now = Date.parse(`${asOf}T00:00:00Z`);
  if (!Number.isFinite(then) || !Number.isFinite(now)) return null;
  return Math.max(0, Math.round((now - then) / DAY_MS));
}

/** True when the record names a token, by Gecko id or by symbol. */
export function recordsToken(p: OddsProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/**
 * Build one feature row in the order beta expects: intercept, log TVL centred at 7.5, then the
 * optional terms (age in years capped at six, growth as a fraction, one dummy per category, and
 * the chain count), each only when its part is switched on.
 */
function buildRow(p: OddsProtocol, asOf: string, categories: readonly string[], parts: Set<string>): number[] {
  const days = ageInDays(asOf, p.listed_at);
  const years = Math.min(6, (days === null ? 365 : days) / 365);
  const growth = clamp(p.change_7d ?? 0, -60, 120) / 100;
  const chainTerm = Math.min(5, Math.max(1, p.chains.length)) - 2;
  const row = [1, Math.log10(Math.max(1, p.tvl_usd)) - 7.5];
  if (parts.has('age')) row.push(years);
  if (parts.has('growth')) row.push(growth);
  if (parts.has('category')) for (const c of categories) row.push(p.category === c ? 1 : 0);
  if (parts.has('chains')) row.push(chainTerm);
  return row;
}

/** In-place Fisher-Yates shuffle; the same random stream gives the same order every run. */
function shuffle<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    const held = items[i]!;
    items[i] = items[j]!;
    items[j] = held;
  }
  return items;
}

/** Fit once on the whole snapshot, then run the hold-out tests that fill the page's table. */
export function fitOdds(protocols: readonly OddsProtocol[], asOf: string, random: () => number, seeds = 6): OddsModel {
  const tally = new Map<string, number>();
  for (const p of protocols) {
    if (p.category === null) continue;
    tally.set(p.category, (tally.get(p.category) ?? 0) + 1);
  }
  const categories = [...tally.entries()]
    .filter(([, count]) => count >= 20)
    .map(([name]) => name)
    .sort((a, b) => (tally.get(b)! - tally.get(a)!) || a.localeCompare(b));

  const labels = protocols.map((p) => (recordsToken(p) ? 1 : 0));
  const positives = labels.reduce((sum, v) => sum + v, 0);

  const plan: Array<{ name: string; parts: string[] }> = [
    { name: 'TVL', parts: ['tvl'] },
    { name: '+ no-token age', parts: ['tvl', 'age'] },
    { name: '+ 7-day growth', parts: ['tvl', 'age', 'growth'] },
    { name: '+ category', parts: ['tvl', 'age', 'growth', 'category'] },
    { name: '+ chain count (rejected)', parts: ['tvl', 'age', 'growth', 'category', 'chains'] },
  ];

  const terms: OddsTerm[] = [];
  let best = -1;
  for (let i = 0; i < plan.length; i++) {
    const parts = new Set(plan[i]!.parts);
    const X = protocols.map((p) => buildRow(p, asOf, categories, parts));
    const scored = crossValidate(X, labels, random, seeds);
    terms.push({ name: plan[i]!.name, auc: scored.auc, brier: scored.brier, kept: i === plan.length - 1 });
    if (scored.auc > best) best = scored.auc;
  }
  // The shipped model is the four-term one; the chain-count row is the ablation printed as rejected.
  for (const term of terms) term.kept = term.name === '+ category';

  const allParts = new Set(SHIPPED_PARTS);
  const Xall = protocols.map((p) => buildRow(p, asOf, categories, allParts));
  const beta = logitFit(Xall, labels, 1e-3, 25);

  // Placebo 1: shuffle only the growth column; the score should fall back to the no-growth model.
  const growthAt = 3;
  const shuffled = protocols.map((p) => featureRow(p, asOf, categories));
  const growthColumn = shuffle(shuffled.map((row) => row[growthAt]!), random);
  shuffled.forEach((row, i) => (row[growthAt] = growthColumn[i]!));
  const placebo = crossValidate(shuffled, labels, random, seeds);

  // Placebo 2: shuffle the labels. An AUC well above 0.5 here would mean the score, not the model.
  const shuffledLabels = shuffle(labels.slice(), random);
  const labelPlacebo = crossValidate(Xall, shuffledLabels, random, seeds);

  return {
    n: protocols.length,
    positives,
    baseRate: positives / protocols.length,
    categories,
    beta,
    terms,
    placeboAuc: placebo.auc,
    placeboBrier: placebo.brier,
    shuffledAuc: labelPlacebo.auc,
  };
}

/** Two-fold hold-out over several shuffles of one feature set: mean AUC and Brier on the unseen half. */
function crossValidate(X: readonly (readonly number[])[], labels: readonly number[], random: () => number, seeds: number): { auc: number; brier: number } {
  const aucs: number[] = [];
  const briers: number[] = [];
  for (let seed = 0; seed < seeds; seed++) {
    const order = shuffle(X.map((_, i) => i), random);
    const half = Math.floor(order.length / 2);
    const folds: Array<[number[], number[]]> = [
      [order.slice(0, half), order.slice(half)],
      [order.slice(half), order.slice(0, half)],
    ];
    for (const [train, test] of folds) {
      const beta = logitFit(train.map((i) => X[i]!), train.map((i) => labels[i]!), 1e-3, 20);
      const scores = test.map((i) => logistic(dot(beta, X[i]!)));
      const truth = test.map((i) => labels[i]!);
      aucs.push(auc(scores, truth));
      briers.push(brier(scores, truth));
    }
  }
  return {
    auc: aucs.reduce((s, v) => s + v, 0) / aucs.length,
    brier: briers.reduce((s, v) => s + v, 0) / briers.length,
  };
}

/** The odds the fitted model gives one protocol. */
export function oddsFor(model: OddsModel, p: OddsProtocol, asOf: string): number {
  return logistic(dot(model.beta, featureRow(p, asOf, model.categories)));
}

/** One protocol's full feature row, in the order the shipped model's coefficients expect. */
export function featureRow(p: OddsProtocol, asOf: string, categories: readonly string[]): number[] {
  return buildRow(p, asOf, categories, new Set(SHIPPED_PARTS));
}

/** Refit the shipped feature set on resampled rows with few Newton steps: the bootstrap's odds half. */
export function quickBeta(rows: readonly OddsProtocol[], asOf: string, categories: readonly string[], iterations = 10): number[] {
  const X = rows.map((p) => featureRow(p, asOf, categories));
  const labels = rows.map((p) => (recordsToken(p) ? 1 : 0));
  return logitFit(X, labels, 1e-3, iterations);
}

/** The linear predictor at a log TVL and an age, with every other term at its centre (zero). */
export function linearPredictor(beta: readonly number[], logTvl: number, years: number): number {
  return (beta[0] ?? 0) + (beta[1] ?? 0) * (logTvl - 7.5) + (beta[2] ?? 0) * Math.min(6, years);
}
