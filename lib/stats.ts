// Small numerical helpers: quantiles, linear algebra, robust and logistic fits, scoring, and
// the seeded folds used by the walk-forward passes. Everything here is deterministic.

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Linear interpolation between the two order statistics that bracket p.
export function quantile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const q = Math.min(1, Math.max(0, p));
  const pos = q * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return s[lo];
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

// Gaussian elimination with partial pivoting. Throws when the system is singular.
export function solve(matrix: number[][], rhs: number[]): number[] {
  const n = matrix.length;
  const a = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    }
    if (Math.abs(a[pivot][col]) < 1e-14) {
      throw new Error(`singular matrix at column ${col}`);
    }
    if (pivot !== col) {
      const tmp = a[pivot];
      a[pivot] = a[col];
      a[col] = tmp;
    }
    const pv = a[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = a[row][col] / pv;
      if (factor === 0) continue;
      for (let k = col; k <= n; k++) a[row][k] -= factor * a[col][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = a[row][n];
    for (let k = row + 1; k < n; k++) sum -= a[row][k] * x[k];
    x[row] = sum / a[row][row];
  }
  return x;
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

// Weighted least squares through the normal equations; X rows already carry the intercept.
export function wls(X: number[][], y: number[], w: number[]): number[] {
  const n = X.length;
  if (n === 0) return [];
  const k = X[0].length;
  const ata: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  const aty = new Array(k).fill(0);
  for (let i = 0; i < n; i++) {
    const wi = w[i];
    for (let j = 0; j < k; j++) {
      aty[j] += wi * X[i][j] * y[i];
      for (let l = 0; l < k; l++) ata[j][l] += wi * X[i][j] * X[i][l];
    }
  }
  return solve(ata, aty);
}

// Huber IRLS: start from an ordinary fit, then down-weight large residuals for 25 rounds.
export function huberFit(
  X: number[][],
  y: number[],
  delta = 1.345,
  iters = 25,
): { coef: number[]; residuals: number[] } {
  const n = X.length;
  if (n === 0) return { coef: [], residuals: [] };
  let weights = new Array(n).fill(1);
  let coef = wls(X, y, weights);

  for (let it = 0; it < iters; it++) {
    const residuals = y.map((yi, i) => yi - dot(X[i], coef));
    const scale = Math.max(median(residuals.map((r) => Math.abs(r))), 1e-6);
    weights = residuals.map((r) => {
      const a = Math.abs(r);
      return a / scale <= delta ? 1 : (delta * scale) / a;
    });
    coef = wls(X, y, weights);
  }

  const residuals = y.map((yi, i) => yi - dot(X[i], coef));
  return { coef, residuals };
}

function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

// Batch gradient descent with an L2 penalty; X rows carry the intercept at index 0.
export function logisticFit(
  X: number[][],
  y: number[],
  opts: { steps?: number; lr?: number; l2?: number } = {},
): { coef: number[] } {
  const steps = opts.steps ?? 30;
  const lr = opts.lr ?? 0.3;
  const l2 = opts.l2 ?? 0.01;
  const n = X.length;
  if (n === 0) return { coef: [] };
  const k = X[0].length;
  let coef = new Array(k).fill(0);

  for (let step = 0; step < steps; step++) {
    const grad = new Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      const p = sigmoid(dot(X[i], coef));
      const err = p - y[i];
      for (let j = 0; j < k; j++) grad[j] += err * X[i][j];
    }
    for (let j = 0; j < k; j++) {
      const penalty = j === 0 ? 0 : l2 * coef[j];
      coef[j] -= lr * (grad[j] / n + penalty);
    }
  }

  return { coef };
}

// Column-wise z-scores, clipped to +-3 so a single outlier cannot dominate a fit.
export function standardise(columns: number[][]): { z: number[][]; mean: number[]; sd: number[] } {
  const mean: number[] = [];
  const sd: number[] = [];
  const z: number[][] = [];

  for (const col of columns) {
    const n = col.length;
    const mu = n === 0 ? 0 : col.reduce((a, b) => a + b, 0) / n;
    let variance = 0;
    for (const x of col) variance += (x - mu) * (x - mu);
    variance = n === 0 ? 0 : variance / n;
    const sigma = Math.max(Math.sqrt(variance), 1e-9);
    mean.push(mu);
    sd.push(sigma);
    z.push(col.map((x) => Math.max(-3, Math.min(3, (x - mu) / sigma))));
  }

  return { z, mean, sd };
}

// Rank-based AUC; ties share the average rank, so a constant score gives 0.5.
export function auc(scores: number[], labels: number[]): number {
  const n = scores.length;
  let positives = 0;
  for (const y of labels) if (y === 1) positives++;
  const negatives = n - positives;
  if (positives === 0 || negatives === 0) return 0.5;

  const order = scores
    .map((score, i) => ({ score, i }))
    .sort((a, b) => a.score - b.score);
  const ranks = new Array(n).fill(0);
  let pos = 0;
  while (pos < n) {
    let end = pos;
    while (end + 1 < n && order[end + 1].score === order[pos].score) end++;
    const avgRank = (pos + end) / 2 + 1;
    for (let k = pos; k <= end; k++) ranks[order[k].i] = avgRank;
    pos = end + 1;
  }

  let rankSum = 0;
  for (let i = 0; i < n; i++) if (labels[i] === 1) rankSum += ranks[i];
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

export function brier(scores: number[], labels: number[]): number {
  if (scores.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < scores.length; i++) {
    const d = scores[i] - labels[i];
    sum += d * d;
  }
  return sum / scores.length;
}

// Small, fast seeded PRNG (mulberry32).
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleIndexes(n: number, seed: number): number[] {
  const out = Array.from({ length: n }, (_, i) => i);
  const rand = mulberry32(seed);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

// Deal the shuffled indexes round-robin so every index lands in exactly one fold.
export function foldsOf(n: number, folds: number, seed: number): number[][] {
  const order = shuffleIndexes(n, seed);
  const out: number[][] = Array.from({ length: folds }, () => []);
  for (let i = 0; i < order.length; i++) out[i % folds].push(order[i]);
  return out;
}
