// Token-odds model: a logistic fit on which protocols already record any token, with
// held-out scoring, a decile calibration, and the per-protocol scorer the board uses.

import type { Protocol } from './snapshot.ts';
import {
  standardise,
  logisticFit,
  brier,
  auc,
  foldsOf,
} from './stats.ts';

export type OddsModel = {
  features: string[];
  mean: number[];
  sd: number[];
  coef: number[];
  base: number;
  brier: number;
  auc: number;
  brierBase: number;
  aucBase: number;
  folds: { brier: number; auc: number }[];
  calibration: { decile: number; predicted: number; realised: number; n: number }[];
  terms: { key: string; label: string; aucWith: number; aucWithout: number; verdict: 'kept' | 'dropped' }[];
};

const FEATURES = [
  'log10 TVL',
  'years listed',
  '7d growth',
  'chains',
  'lending',
  'dexs',
  'yield',
  'rwa',
  'bridge',
  'cex',
  'product',
];
const LABELS = [...FEATURES];

// Same reference date as the launch-value model, parsed by hand so no clock is read.
const REFERENCE_YEAR = 2026 + 10 / 12 + 13 / 365.25;

function yearsSince(date: string | null): number {
  if (!date) return 0;
  const parts = date.split('-');
  if (parts.length !== 3) return 0;
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return 0;
  const year = y + (m - 1) / 12 + (d - 1) / 365.25;
  return Math.max(0, REFERENCE_YEAR - year);
}

function clip(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

function log10(x: number): number {
  return Math.log(x) / Math.LN10;
}

// Raw feature columns, in the fixed order above, over a set of protocols.
function featureColumns(protocols: Protocol[]): number[][] {
  const tvl = protocols.map((p) => log10(Math.max(p.tvl_usd, 1)));
  const years = protocols.map((p) => yearsSince(p.listed_at));
  const growth = protocols.map((p) => clip(p.change_7d ?? 0, -50, 50));
  const chains = protocols.map((p) => p.chains.length);
  const dummy = (name: string) => protocols.map((p) => (p.category === name ? 1 : 0));

  return [tvl, years, growth, chains, dummy('Lending'), dummy('Dexs'), dummy('Yield'), dummy('RWA'), dummy('Bridge'), dummy('CEX'), protocols.map(product)];
}

function product(p: Protocol): number {
  const text = `${p.name} ${p.slug}`;
  return /\b(?:v2|v3|2\.0|3\.0)\b/i.test(text) || /\b(?:wrapped|staked|staking)\b/i.test(text) || /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i.test(p.name) || /^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i.test(p.slug) || ['Bridge','Canonical Bridge','Liquid Staking','Liquid Restaking','Restaked BTC','CEX'].includes(p.category ?? '') ? 1 : 0;
}

function rawFeatures(p: Protocol): number[] {
  return [
    log10(Math.max(p.tvl_usd, 1)),
    yearsSince(p.listed_at),
    clip(p.change_7d ?? 0, -50, 50),
    p.chains.length,
    p.category === 'Lending' ? 1 : 0,
    p.category === 'Dexs' ? 1 : 0,
    p.category === 'Yield' ? 1 : 0,
    p.category === 'RWA' ? 1 : 0,
    p.category === 'Bridge' ? 1 : 0,
    p.category === 'CEX' ? 1 : 0,
    product(p),
  ];
}

function rowsFromZ(z: number[][]): number[][] {
  const n = z[0]?.length ?? 0;
  const rows: number[][] = [];
  for (let i = 0; i < n; i++) {
    const row = [1];
    for (let j = 0; j < z.length; j++) row.push(z[j][i]);
    rows.push(row);
  }
  return rows;
}

function scoresOf(X: number[][], coef: number[]): number[] {
  return X.map((row) => {
    let z = 0;
    for (let j = 0; j < row.length; j++) z += row[j] * coef[j];
    return sigmoid(z);
  });
}

export function fitTokenOdds(protocols: Protocol[], seed: number): OddsModel {
  const labels = protocols.map((p) => (p.gecko_id !== null || p.symbol !== null || (p.mcap_usd ?? 0) > 0 ? 1 : 0));
  const base = labels.reduce((a, b) => a + b, 0) / labels.length;

  const rawColumns = featureColumns(protocols);
  const { z, mean, sd } = standardise(rawColumns);
  const X = rowsFromZ(z);

  const { coef } = logisticFit(X, labels, { steps: 30, lr: 0.3, l2: 0.01 });
  const fullScores = scoresOf(X, coef);

  const baseScores = new Array(protocols.length).fill(base);

  const folds = foldsOf(protocols.length, 5, seed);
  const foldScores: { brier: number; auc: number }[] = [];
  for (const testIdx of folds) {
    const test = new Set(testIdx);
    const trainIdx: number[] = [];
    for (let i = 0; i < protocols.length; i++) if (!test.has(i)) trainIdx.push(i);

    const trainX = trainIdx.map((i) => X[i]);
    const trainY = trainIdx.map((i) => labels[i]);
    const foldFit = logisticFit(trainX, trainY, { steps: 30, lr: 0.3, l2: 0.01 });

    const testX = testIdx.map((i) => X[i]);
    const testY = testIdx.map((i) => labels[i]);
    const testScores = scoresOf(testX, foldFit.coef);
    foldScores.push({ brier: brier(testScores, testY), auc: auc(testScores, testY) });
  }

  // Deciles by predicted odds over the full fit; groups differ in size by at most one.
  const order = fullScores
    .map((score, i) => ({ score, label: labels[i] }))
    .sort((a, b) => a.score - b.score);
  const n = order.length;
  const calibration: { decile: number; predicted: number; realised: number; n: number }[] = [];
  for (let d = 0; d < 10; d++) {
    const start = Math.floor((d * n) / 10);
    const end = Math.floor(((d + 1) * n) / 10);
    const group = order.slice(start, end);
    if (group.length === 0) {
      calibration.push({ decile: d + 1, predicted: 0, realised: 0, n: 0 });
      continue;
    }
    const predicted = group.reduce((a, g) => a + g.score, 0) / group.length;
    const realised = group.reduce((a, g) => a + g.label, 0) / group.length;
    calibration.push({ decile: d + 1, predicted, realised, n: group.length });
  }

  return {
    features: [...FEATURES],
    mean,
    sd,
    coef,
    base,
    brier: brier(fullScores, labels),
    auc: auc(fullScores, labels),
    brierBase: brier(baseScores, labels),
    aucBase: auc(baseScores, labels),
    folds: foldScores,
    calibration,
    terms: FEATURES.map((key, j) => {
      const withoutX = X.map((row) => row.filter((_, k) => k !== j + 1));
      const fit = logisticFit(withoutX, labels, { steps: 30, lr: 0.3, l2: 0.01 });
      const aucWithout = auc(scoresOf(withoutX, fit.coef), labels);
      const aucWith = auc(fullScores, labels);
      return { key, label: LABELS[j], aucWith, aucWithout, verdict: aucWith - aucWithout >= 0.01 ? 'kept' as const : 'dropped' as const };
    }),
  };
}

// Standardise one protocol with the model's stored moments, then apply the sigmoid.
export function tokenOdds(model: OddsModel, p: Protocol): number {
  const raw = rawFeatures(p);
  let z = model.coef[0];
  for (let j = 0; j < raw.length; j++) {
    const value = Math.max(-3, Math.min(3, (raw[j] - model.mean[j]) / model.sd[j]));
    z += model.coef[j + 1] * value;
  }
  const score = sigmoid(z);
  return Math.max(0.01, Math.min(0.99, score));
}
