// A tiny, dependency-free numeric toolbox. Every figure the radar publishes is computed here, so
// keeping the routines together is what makes the model readable: one file, one set of primitives,
// no hidden state. The generator is seeded so a rerun produces exactly the same bytes.

/** Centre of a sorted sample: the middle element, or the average of the two middles for an even count. */
export function median(values: readonly number[]): number {
  const ordered = values.slice().sort((a, b) => a - b);
  if (ordered.length === 0) return 0;
  const half = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[half]!;
  return (ordered[half - 1]! + ordered[half]!) / 2;
}

/** The p-quantile (p in 0..1), interpolating linearly between neighbouring order statistics. */
export function quantile(values: readonly number[], p: number): number {
  const ordered = values.slice().sort((a, b) => a - b);
  if (ordered.length === 0) return 0;
  if (ordered.length === 1) return ordered[0]!;
  const position = Math.min(1, Math.max(0, p)) * (ordered.length - 1);
  const below = Math.floor(position);
  const above = Math.ceil(position);
  if (below === above) return ordered[below]!;
  return ordered[below]! + (ordered[above]! - ordered[below]!) * (position - below);
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

/** Population standard deviation (divides by n, not n - 1). */
export function stdev(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const centre = mean(values);
  let squared = 0;
  for (const value of values) squared += (value - centre) * (value - centre);
  return Math.sqrt(squared / values.length);
}

/** Keep a value within the closed interval lo..hi. */
export function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/**
 * Solve a small square system A x = b by Gaussian elimination with partial pivoting.
 * The largest-magnitude candidate in the current column becomes the pivot; every other row is
 * cleared against it. With at most a couple of dozen columns this dense form is plenty.
 */
export function solve(A: readonly (readonly number[])[], b: readonly number[]): number[] {
  const n = b.length;
  const rows: number[][] = [];
  for (let i = 0; i < n; i++) rows.push([...A[i]!, b[i]!]);
  for (let col = 0; col < n; col++) {
    let best = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(rows[row]![col]!) > Math.abs(rows[best]![col]!)) best = row;
    }
    if (best !== col) {
      const held = rows[best]!;
      rows[best] = rows[col]!;
      rows[col] = held;
    }
    const pivot = rows[col]![col]!;
    if (Math.abs(pivot) < 1e-12) continue;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const ratio = rows[row]![col]! / pivot;
      if (ratio === 0) continue;
      for (let k = col; k <= n; k++) rows[row]![k] = rows[row]![k]! - ratio * rows[col]![k]!;
    }
  }
  const solution: number[] = [];
  for (let i = 0; i < n; i++) {
    const pivot = rows[i]![i]!;
    solution.push(Math.abs(pivot) < 1e-12 ? 0 : rows[i]![n]! / pivot);
  }
  return solution;
}

/** Weighted least squares: the beta that minimises sum_r w_r (y_r - x_r . beta)^2. */
export function weightedLeastSquares(X: readonly (readonly number[])[], y: readonly number[], w: readonly number[]): number[] {
  const k = X[0]?.length ?? 0;
  const normal: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < k; i++) {
    normal.push(new Array<number>(k).fill(0));
    rhs.push(0);
  }
  for (let r = 0; r < X.length; r++) {
    const row = X[r]!;
    const target = y[r]!;
    for (let i = 0; i < k; i++) {
      const wi = w[r]! * row[i]!;
      rhs[i] = rhs[i]! + wi * target;
      for (let j = 0; j <= i; j++) normal[i]![j] = normal[i]![j]! + wi * row[j]!;
    }
  }
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) normal[i]![j] = normal[j]![i]!;
  return solve(normal, rhs);
}

/**
 * Huber line by iteratively reweighted least squares. At each pass the residual scale is the median
 * absolute residual times 1.4826 (a robust stand-in for the standard deviation); residuals beyond
 * delta scales are down-weighted, so a few odd market caps cannot bend the whole curve.
 */
export function huberFit(X: readonly (readonly number[])[], y: readonly number[], delta = 1.345, iterations = 25): number[] {
  const weights = X.map(() => 1);
  let beta = weightedLeastSquares(X, y, weights);
  for (let step = 0; step < iterations; step++) {
    const residuals: number[] = [];
    for (let r = 0; r < X.length; r++) residuals.push(y[r]! - dot(beta, X[r]!));
    const scale = Math.max(median(residuals.map((v) => Math.abs(v))) * 1.4826, 1e-6);
    for (let r = 0; r < X.length; r++) {
      const z = Math.abs(residuals[r]!) / scale;
      weights[r] = z <= delta ? 1 : delta / z;
    }
    beta = weightedLeastSquares(X, y, weights);
  }
  return beta;
}

/** Inner product of two equal-length vectors. */
export function dot(a: readonly number[], b: readonly number[]): number {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += a[i]! * b[i]!;
  return total;
}

/** The logistic (sigmoid) function, clamped so the exponential never overflows. */
export function logistic(z: number): number {
  const t = clamp(z, -30, 30);
  return 1 / (1 + Math.exp(-t));
}

/**
 * Ridge logistic regression by Newton steps, returning the coefficient vector. The ridge penalty
 * keeps the near-collinear category dummies from blowing up on a small cross-section.
 */
export function logitFit(X: readonly (readonly number[])[], y: readonly number[], ridge = 1e-3, iterations = 25): number[] {
  const k = X[0]?.length ?? 0;
  let beta = new Array<number>(k).fill(0);
  for (let step = 0; step < iterations; step++) {
    const hessian: number[][] = [];
    const gradient: number[] = [];
    for (let i = 0; i < k; i++) {
      hessian.push(new Array<number>(k).fill(0));
      gradient.push(0);
    }
    for (let r = 0; r < X.length; r++) {
      const row = X[r]!;
      const p = logistic(dot(beta, row));
      const weight = Math.max(p * (1 - p), 1e-9);
      const gap = y[r]! - p;
      for (let i = 0; i < k; i++) {
        gradient[i] = gradient[i]! + row[i]! * gap;
        for (let j = 0; j < k; j++) hessian[i]![j] = hessian[i]![j]! + row[i]! * row[j]! * weight;
      }
    }
    for (let i = 0; i < k; i++) hessian[i]![i] = hessian[i]![i]! + ridge;
    const move = solve(hessian, gradient);
    beta = beta.map((v, i) => v + move[i]!);
  }
  return beta;
}

/** Area under the ROC curve in Mann-Whitney form; tied scores share their average rank. */
export function auc(scores: readonly number[], labels: readonly number[]): number {
  const ordered = scores.map((score, index) => ({ score, index })).sort((a, b) => a.score - b.score);
  const ranks = new Array<number>(scores.length).fill(0);
  let start = 0;
  while (start < ordered.length) {
    let stop = start;
    while (stop + 1 < ordered.length && ordered[stop + 1]!.score === ordered[start]!.score) stop++;
    const shared = (start + 1 + stop + 1) / 2;
    for (let k = start; k <= stop; k++) ranks[ordered[k]!.index] = shared;
    start = stop + 1;
  }
  let positives = 0;
  for (const label of labels) if (label === 1) positives++;
  const negatives = labels.length - positives;
  if (positives === 0 || negatives === 0) return 0.5;
  let rankSum = 0;
  for (let i = 0; i < labels.length; i++) if (labels[i] === 1) rankSum += ranks[i]!;
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

/** Brier score: mean squared error of a probability forecast. Smaller is better. */
export function brier(scores: readonly number[], labels: readonly number[]): number {
  if (scores.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < scores.length; i++) total += (scores[i]! - labels[i]!) ** 2;
  return total / scores.length;
}

/** Seeded mulberry32 generator: same seed, same stream of numbers. */
export function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** An index in 0..n-1 drawn from the generator. */
export function pick(random: () => number, n: number): number {
  return Math.min(n - 1, Math.floor(random() * n));
}
