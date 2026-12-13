// Launch-value model: a robust log-log curve over priced peers, shrunk category effects,
// walk-forward term survival, and the per-protocol value those pieces produce.

import type { Protocol } from './snapshot.ts';
import { hasCap } from './snapshot.ts';
import { huberFit, median, quantile, foldsOf } from './stats.ts';

export type Curve = {
  a: number;
  b: number;
  n: number;
  residuals: number[];
  band: { p10: number; p25: number; p50: number; p75: number; p90: number };
};

export type CategoryEffect = { mult: number; n: number };

export type TermTest = {
  key: string;
  label: string;
  without: number;
  with: number;
  verdict: 'kept' | 'dropped';
  coef?: number;
};

const MIN_TVL = 1_000_000;

// The snapshot is dated 2026-11-14. Parsing the date by hand keeps the age term deterministic
// and free of the wall clock; a decimal year is all the model needs.
const REFERENCE_YEAR = 2026 + 10 / 12 + 13 / 365.25;

function decimalYear(date: string | null): number | null {
  if (!date) return null;
  const parts = date.split('-');
  if (parts.length !== 3) return null;
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return y + (m - 1) / 12 + (d - 1) / 365.25;
}

function yearsSince(date: string | null): number {
  const year = decimalYear(date);
  if (year === null) return 0;
  return Math.max(0, REFERENCE_YEAR - year);
}

function clip(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function log10(x: number): number {
  return Math.log(x) / Math.LN10;
}

function usable(comps: Protocol[]): Protocol[] {
  return comps.filter((p) => hasCap(p) && p.tvl_usd >= MIN_TVL);
}

// Huber log-log fit over the priced comps; the band is the residual quantile spread.
export function fitLaunchCurve(comps: Protocol[]): Curve {
  const rows = usable(comps);
  if (rows.length === 0) {
    return {
      a: 0,
      b: 0,
      n: 0,
      residuals: [],
      band: { p10: 0, p25: 0, p50: 0, p75: 0, p90: 0 },
    };
  }

  const X = rows.map((p) => [1, log10(p.tvl_usd)]);
  const y = rows.map((p) => log10(p.mcap_usd as number));
  const { coef, residuals } = huberFit(X, y);

  return {
    a: coef[0],
    b: coef[1],
    n: rows.length,
    residuals,
    band: {
      p10: quantile(residuals, 0.1),
      p25: quantile(residuals, 0.25),
      p50: quantile(residuals, 0.5),
      p75: quantile(residuals, 0.75),
      p90: quantile(residuals, 0.9),
    },
  };
}

function residualOf(p: Protocol, curve: Curve): number {
  return log10(p.mcap_usd as number) - (curve.a + curve.b * log10(p.tvl_usd));
}

// Median residual per category, shrunk toward 1 by n/(n+5), then exponentiated and clamped.
export function categoryMultipliers(
  comps: Protocol[],
  curve: Curve,
): Map<string, CategoryEffect> {
  const groups = new Map<string, number[]>();
  for (const p of usable(comps)) {
    const key = p.category ?? '';
    const list = groups.get(key);
    if (list) list.push(residualOf(p, curve));
    else groups.set(key, [residualOf(p, curve)]);
  }

  const out = new Map<string, CategoryEffect>();
  for (const [key, residuals] of groups) {
    const n = residuals.length;
    const shrink = n / (n + 5);
    const mult = Math.pow(10, median(residuals) * shrink);
    out.set(key, { mult: clip(mult, 0.4, 3.0), n });
  }
  return out;
}

function round4(x: number): number {
  return Math.round(x * 10000) / 10000;
}

// Each candidate term gets a 5-fold test: does adding it to [1, log10 TVL] lower the median
// absolute held-out log error by at least 1%? A kept term also reports its full-fit coefficient.
export function termSurvival(
  comps: Protocol[],
  curve: Curve,
  seed: number,
): { terms: TermTest[]; kept: number; tested: number } {
  const rows = usable(comps);
  const cats = categoryMultipliers(rows, curve);
  const n = rows.length;

  const x = rows.map((p) => log10(p.tvl_usd));
  const y = rows.map((p) => log10(p.mcap_usd as number));
  const folds = foldsOf(n, 5, seed);

  const defs: { key: string; label: string; value: (p: Protocol) => number }[] = [
    {
      key: 'category',
      label: 'category multiplier',
      value: (p) => log10(cats.get(p.category ?? '')?.mult ?? 1),
    },
    {
      key: 'growth',
      label: '7-day growth',
      value: (p) => clip(p.change_7d ?? 0, -50, 50) / 10,
    },
    {
      key: 'age',
      label: 'years with no token',
      value: (p) => Math.log1p(yearsSince(p.listed_at)),
    },
    {
      key: 'chains',
      label: 'chain count',
      value: (p) => Math.log2(1 + p.chains.length),
    },
  ];

  const terms: TermTest[] = [];
  let kept = 0;

  for (const def of defs) {
    const values = rows.map(def.value);
    const errorsWithout: number[] = [];
    const errorsWith: number[] = [];

    for (const testIdx of folds) {
      const test = new Set(testIdx);
      const trainIdx: number[] = [];
      for (let i = 0; i < n; i++) if (!test.has(i)) trainIdx.push(i);

      const Xbase = trainIdx.map((i) => [1, x[i]]);
      const Xterm = trainIdx.map((i) => [1, x[i], values[i]]);
      const yTrain = trainIdx.map((i) => y[i]);
      const baseFit = huberFit(Xbase, yTrain);
      const termFit = huberFit(Xterm, yTrain);

      for (const i of testIdx) {
        const basePred = baseFit.coef[0] + baseFit.coef[1] * x[i];
        const termPred =
          termFit.coef[0] + termFit.coef[1] * x[i] + termFit.coef[2] * values[i];
        errorsWithout.push(Math.abs(y[i] - basePred));
        errorsWith.push(Math.abs(y[i] - termPred));
      }
    }

    const without = round4(median(errorsWithout));
    const withTerm = round4(median(errorsWith));
    const verdict: 'kept' | 'dropped' = withTerm <= without * 0.99 ? 'kept' : 'dropped';

    const test: TermTest = {
      key: def.key,
      label: def.label,
      without,
      with: withTerm,
      verdict,
    };

    if (verdict === 'kept') {
      kept++;
      const fullX = rows.map((p, i) => [1, x[i], values[i]]);
      const fit = huberFit(fullX, y);
      test.coef = fit.coef[2];
    }

    terms.push(test);
  }

  return { terms, kept, tested: defs.length };
}

// One 5-fold pass on the plain curve: how far off the held-out peers are, and how often they
// fall inside the printed residual bands.
export function walkForward(
  comps: Protocol[],
  seed: number,
): { n: number; medianMultiple: number; cov50: number; cov80: number } {
  const rows = usable(comps);
  const n = rows.length;
  if (n === 0) return { n: 0, medianMultiple: 0, cov50: 0, cov80: 0 };

  const curve = fitLaunchCurve(rows);
  const x = rows.map((p) => log10(p.tvl_usd));
  const y = rows.map((p) => log10(p.mcap_usd as number));
  const folds = foldsOf(n, 5, seed);

  const errors: number[] = [];
  for (const testIdx of folds) {
    const test = new Set(testIdx);
    const trainIdx: number[] = [];
    for (let i = 0; i < n; i++) if (!test.has(i)) trainIdx.push(i);

    const fit = huberFit(
      trainIdx.map((i) => [1, x[i]]),
      trainIdx.map((i) => y[i]),
    );

    for (const i of testIdx) {
      const pred = fit.coef[0] + fit.coef[1] * x[i];
      errors.push(y[i] - pred);
    }
  }

  const multiples = errors.map((e) => Math.pow(10, e));
  const inside = (lo: number, hi: number) =>
    errors.filter((e) => e >= lo && e <= hi).length / errors.length;

  return {
    n: errors.length,
    medianMultiple: median(multiples),
    cov50: inside(curve.band.p25, curve.band.p75),
    cov80: inside(curve.band.p10, curve.band.p90),
  };
}

// The curve times every term the walk-forward kept. A dropped term contributes exactly 1.
export function launchValue(
  p: Protocol,
  curve: Curve,
  cats: Map<string, CategoryEffect>,
  kept: TermTest[],
): number {
  const tvl = p.tvl_usd;
  if (tvl <= 0) return 0;

  let value = Math.pow(10, curve.a + curve.b * log10(tvl));
  const byKey = new Map(kept.map((t) => [t.key, t]));

  const category = byKey.get('category');
  if (category) value *= cats.get(p.category ?? '')?.mult ?? 1;

  const growth = byKey.get('growth');
  if (growth && growth.coef !== undefined) {
    const term = clip(p.change_7d ?? 0, -50, 50) / 10;
    value *= Math.pow(10, growth.coef * term);
  }

  const age = byKey.get('age');
  if (age && age.coef !== undefined) {
    value *= Math.pow(10, age.coef * Math.log1p(yearsSince(p.listed_at)));
  }

  const chains = byKey.get('chains');
  if (chains && chains.coef !== undefined) {
    value *= Math.pow(10, chains.coef * Math.log2(1 + p.chains.length));
  }

  return value;
}
