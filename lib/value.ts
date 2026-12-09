// Launch value: the market cap a protocol's token might carry if nothing about the record changed.
//
// We fit one line through the protocols that already trade a token — log10(mcap) against log10(TVL) —
// and then ask it to price protocols it never saw. The line is Huber, not plain least squares, so a
// single wildly mispriced token cannot pull the whole board with it. The page shows both hold-out
// folds and what they say about the two simpler alternatives.
//
//   fit        the Huber line, its sample size, R^2, residual scale and median mcap/TVL multiple
//   band       residual quantiles from the same sample (q10..q90), printed as the interval
//   projected  the fully diluted value this TVL maps to on the curve
//   coverage   how often a held-out protocol landed inside the band the fit drew for it

import { dot, huberFit, median, quantile } from './stats.ts';

/** Below this much TVL (and market cap) a protocol says nothing useful about the curve. */
const FLOOR_USD = 1_000_000;

/** True when an amount is present, finite and at least the floor. */
function atLeast(amount: number | null, floor: number): boolean {
  return amount !== null && Number.isFinite(amount) && amount >= floor;
}

export interface PricedProtocol {
  tvl_usd: number;
  mcap_usd: number | null;
}

/** Everything the fit learned, plus the pieces the page prints beside it. */
export interface ValueFit {
  n: number;
  a: number;
  b: number;
  r2: number;
  sd: number;
  medianRatio: number;
  q10: number;
  q25: number;
  q75: number;
  q90: number;
}

/** What the curve misses by on unseen protocols, and how often its printed bands hold. */
export interface ValueHoldout {
  medianMiss: number;
  rmse: number;
  within2: number;
  coverage50: number;
  coverage80: number;
  flatMiss: number;
  starterMiss: number;
  folds: number;
  tested: number;
}

/** The log-space sample the fit and the checks both draw from. */
interface LogSample {
  tvl: number[];
  mcap: number[];
  ratios: number[];
}

function collect(rows: readonly PricedProtocol[]): LogSample {
  const tvl: number[] = [];
  const mcap: number[] = [];
  const ratios: number[] = [];
  for (const row of rows) {
    if (!atLeast(row.mcap_usd, FLOOR_USD) || !atLeast(row.tvl_usd, FLOOR_USD)) continue;
    tvl.push(Math.log10(row.tvl_usd));
    mcap.push(Math.log10(row.mcap_usd!));
    ratios.push(row.mcap_usd! / row.tvl_usd);
  }
  return { tvl, mcap, ratios };
}

/** Fit the robust line through the priced sample. */
export function fitValue(protocols: readonly PricedProtocol[]): ValueFit {
  const { tvl, mcap, ratios } = collect(protocols);
  const n = tvl.length;
  if (n < 3) {
    return {
      n,
      a: n === 1 ? mcap[0]! : 0,
      b: 0,
      r2: 0,
      sd: 0,
      medianRatio: median(ratios),
      q10: 0,
      q25: 0,
      q75: 0,
      q90: 0,
    };
  }

  const design = tvl.map((x) => [1, x]);
  const beta = huberFit(design, mcap);
  const a = beta[0]!;
  const b = beta[1]!;

  const residuals = mcap.map((y, i) => y - (a + b * tvl[i]!));
  const centre = mcap.reduce((sum, y) => sum + y, 0) / n;
  const sse = residuals.reduce((sum, r) => sum + r * r, 0);
  const sst = mcap.reduce((sum, y) => sum + (y - centre) ** 2, 0);

  return {
    n,
    a,
    b,
    r2: sst === 0 ? 0 : Math.max(0, 1 - sse / sst),
    sd: Math.sqrt(sse / Math.max(1, n - 2)),
    medianRatio: median(ratios),
    q10: quantile(residuals, 0.1),
    q25: quantile(residuals, 0.25),
    q75: quantile(residuals, 0.75),
    q90: quantile(residuals, 0.9),
  };
}

/** The fully diluted value the line gives a protocol at this TVL. */
export function projected(fit: ValueFit, tvl: number): number {
  if (!(tvl > 0)) return 0;
  return 10 ** (fit.a + fit.b * Math.log10(tvl));
}

/** The low and high edge of the band at this TVL: the centre times each residual quantile. */
export function band(fit: ValueFit, tvl: number, lowQ: number, highQ: number): [number, number] {
  const centre = projected(fit, tvl);
  return [centre * 10 ** lowQ, centre * 10 ** highQ];
}

interface LineMisses {
  medianMiss: number;
  rmse: number;
  misses: number[];
  within2: number;
}

function inSampleMisses(rows: readonly PricedProtocol[]): LineMisses {
  const { tvl, mcap } = collect(rows);
  if (tvl.length < 3) return { medianMiss: 0, rmse: 0, misses: [], within2: 0 };
  const beta = huberFit(tvl.map((x) => [1, x]), mcap);
  const misses = mcap.map((y, i) => Math.abs(y - (beta[0]! + beta[1]! * tvl[i]!)));
  return {
    medianMiss: 10 ** median(misses),
    rmse: Math.sqrt(misses.reduce((sum, v) => sum + v * v, 0) / misses.length),
    misses,
    within2: misses.filter((v) => v <= Math.log10(2)).length / misses.length,
  };
}

/** The in-sample fit's own miss list, reused as the page's sanity line. */
export function fittedMisses(protocols: readonly PricedProtocol[]): number[] {
  return inSampleMisses(protocols).misses;
}

/** One shuffle's index order, drawn the same way every time so the run is reproducible. */
function shuffled(size: number, random: () => number): number[] {
  const order: number[] = [];
  for (let i = 0; i < size; i++) order.push(i);
  for (let i = size - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    const held = order[i]!;
    order[i] = order[j]!;
    order[j] = held;
  }
  return order;
}

/** Both directions of a two-fold split: first half then second, and the reverse. */
function foldsOf(order: readonly number[]): Array<[number[], number[]]> {
  const half = Math.floor(order.length / 2);
  const first = order.slice(0, half);
  const second = order.slice(half);
  return [
    [first, second],
    [second, first],
  ];
}

/**
 * Split the priced sample in two, refit on one half and predict the other, across several shuffles.
 * Reports the median multiplicative miss, log10 RMSE, the share within a factor of two, and how often
 * the printed 50% and 80% bands held — with the flat-multiple and starter models as baselines.
 */
export function holdout(protocols: readonly PricedProtocol[], random: () => number, seeds = 8): ValueHoldout {
  const sample = protocols.filter((p) => atLeast(p.mcap_usd, FLOOR_USD) && atLeast(p.tvl_usd, FLOOR_USD));
  const misses: number[] = [];
  const flatMisses: number[] = [];
  const starterMisses: number[] = [];
  let within2Count = 0;
  let inside50 = 0;
  let inside80 = 0;
  let folds = 0;

  for (let seed = 0; seed < seeds; seed++) {
    const order = shuffled(sample.length, random);
    for (const [trainIdx, testIdx] of foldsOf(order)) {
      const train = trainIdx.map((i) => sample[i]!);
      const test = testIdx.map((i) => sample[i]!);
      const fitted = fitValue(train);
      const flat = median(train.map((p) => p.mcap_usd! / p.tvl_usd));
      for (const p of test) {
        const logTvl = Math.log10(p.tvl_usd);
        const predicted = fitted.a + fitted.b * logTvl;
        const actual = Math.log10(p.mcap_usd!);
        const residual = predicted - actual;
        misses.push(residual);
        if (Math.abs(residual) <= Math.log10(2)) within2Count++;
        if (residual >= fitted.q25 && residual <= fitted.q75) inside50++;
        if (residual >= fitted.q10 && residual <= fitted.q90) inside80++;
        flatMisses.push(Math.log10(flat * p.tvl_usd) - actual);
        starterMisses.push(Math.log10(0.25 * p.tvl_usd) - actual);
      }
      folds++;
    }
  }

  const tested = misses.length;
  return {
    medianMiss: 10 ** median(misses.map((v) => Math.abs(v))),
    rmse: Math.sqrt(misses.reduce((sum, v) => sum + v * v, 0) / Math.max(1, tested)),
    within2: within2Count / Math.max(1, tested),
    coverage50: inside50 / Math.max(1, tested),
    coverage80: inside80 / Math.max(1, tested),
    flatMiss: 10 ** median(flatMisses.map((v) => Math.abs(v))),
    starterMiss: 10 ** median(starterMisses.map((v) => Math.abs(v))),
    folds,
    tested,
  };
}

/** One term's hold-out record: the miss and log10 RMSE it reaches when added to the size line. */
export interface ValueTerm {
  name: string;
  miss: number;
  rmse: number;
  kept: boolean;
}

/** The fields a value term is allowed to read. */
export interface TermProtocol extends PricedProtocol {
  change_7d: number | null;
  listed_at: string | null;
  category: string | null;
}

const DAY_MS = 86_400_000;

function yearsListed(asOf: string, listedAt: string | null): number {
  if (listedAt === null) return 1;
  const then = Date.parse(listedAt + 'T00:00:00Z');
  const now = Date.parse(asOf + 'T00:00:00Z');
  if (!Number.isFinite(then) || !Number.isFinite(now)) return 1;
  return Math.max(0, (now - then) / DAY_MS) / 365;
}

interface Variant {
  name: string;
  features: (p: TermProtocol) => number[];
}

/**
 * The same two-fold hold-out across four value models: the size curve by itself, then that curve with
 * seven-day growth, no-token age, and a category tilt added one at a time. The page prints what each
 * term does to the miss; the shipped model keeps only the first.
 */
export function termTests(protocols: readonly TermProtocol[], asOf: string, random: () => number, seeds = 8): ValueTerm[] {
  const sample = protocols.filter((p) => atLeast(p.mcap_usd, FLOOR_USD) && atLeast(p.tvl_usd, FLOOR_USD));

  const tally = new Map<string, number>();
  for (const p of sample) {
    if (p.category !== null) tally.set(p.category, (tally.get(p.category) ?? 0) + 1);
  }
  const categories = [...tally.entries()]
    .filter(([, count]) => count >= 8)
    .map(([name]) => name)
    .sort();

  const variants: Variant[] = [
    { name: 'TVL size curve', features: (p) => [1, Math.log10(p.tvl_usd)] },
    { name: '+ 7-day growth', features: (p) => [1, Math.log10(p.tvl_usd), (p.change_7d ?? 0) / 100] },
    { name: '+ no-token age', features: (p) => [1, Math.log10(p.tvl_usd), Math.min(6, yearsListed(asOf, p.listed_at))] },
    {
      name: '+ category',
      features: (p) => [1, Math.log10(p.tvl_usd), ...categories.map((c) => (p.category === c ? 1 : 0))],
    },
  ];

  return variants.map((variant, rank) => {
    const misses: number[] = [];
    for (let seed = 0; seed < seeds; seed++) {
      const order = shuffled(sample.length, random);
      for (const [trainIdx, testIdx] of foldsOf(order)) {
        const train = trainIdx.map((i) => sample[i]!);
        const beta = huberFit(train.map((p) => variant.features(p)), train.map((p) => Math.log10(p.mcap_usd!)));
        for (const i of testIdx) {
          const p = sample[i]!;
          misses.push(Math.abs(dot(beta, variant.features(p)) - Math.log10(p.mcap_usd!)));
        }
      }
    }
    return {
      name: variant.name,
      miss: 10 ** median(misses),
      rmse: Math.sqrt(misses.reduce((sum, v) => sum + v * v, 0) / Math.max(1, misses.length)),
      kept: rank === 0,
    };
  });
}
