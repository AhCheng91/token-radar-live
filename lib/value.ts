// The value model: a log-log fit of market cap on TVL over the tokenised protocols, then a per-protocol
// projection tilted by seven-day growth, maturity and a float share. Standard library only.
//
//   fit        log(mcap) = a + b * log(tvl), ordinary least squares over the sample with at least $1M of
//              both TVL and market cap; r2 the coefficient of determination, sd = sqrt(SSE / (n - 2)),
//              medianRatio the median of mcap / tvl over the same sample
//   projected  exp(a + b * log(tvl_usd))
//   band       projected * exp(-sd) .. projected * exp(+sd), the one-sigma band
//   growth     1 + 0.5 * clamp(change_7d, -60, 120) / 100, exactly 1 when change_7d is null
//   maturity   0.70 + 0.30 * min(ageDays, 1095) / 1095, 365 days when listed_at is null
//   implied    max(1, round(projected * growthTilt * maturityTilt * floatShare))

/** The sample's minimum: a protocol needs at least this much TVL and market cap to inform the fit. */
const MIN_USD = 1_000_000;

/** The share of a projected value a launched token's float is assumed to carry. */
export const FLOAT_SHARE = 0.25;

const DAY_MS = 86_400_000;

/** A protocol's figures the fit needs. */
export interface FitProtocol {
  tvl_usd: number;
  mcap_usd: number | null;
}

/** The fit: its sample size, line, fit quality, residual scale and typical multiple. */
export interface ValueFit {
  n: number;
  a: number;
  b: number;
  r2: number;
  sd: number;
  medianRatio: number;
}

/** A protocol's figures the projection needs. */
export interface ValueProtocol {
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
}

/** One protocol's projected value, its band, the two tilts and the implied value. */
export interface ValueResult {
  projected: number;
  bandLow: number;
  bandHigh: number;
  growthTilt: number;
  maturityTilt: number;
  floatShare: number;
  implied: number;
}

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A value held within `lo`..`hi`. */
function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** The median of a non-empty list, the mean of the two middle values when the count is even. */
function median(values: number[]): number {
  const sorted = values.slice().sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Fit `log(mcap) = a + b * log(tvl)` by ordinary least squares over the protocols with at least $1M of
 * both market cap and TVL. Returns the sample size, the line, r2, the residual standard deviation and
 * the median mcap/tvl multiple.
 */
export function fitValue(protocols: readonly FitProtocol[]): ValueFit {
  const xs: number[] = [];
  const ys: number[] = [];
  const ratios: number[] = [];
  for (const p of protocols) {
    if (p.mcap_usd === null || !Number.isFinite(p.mcap_usd) || p.mcap_usd < MIN_USD) continue;
    if (!Number.isFinite(p.tvl_usd) || p.tvl_usd < MIN_USD) continue;
    xs.push(Math.log(p.tvl_usd));
    ys.push(Math.log(p.mcap_usd));
    ratios.push(p.mcap_usd / p.tvl_usd);
  }
  const n = xs.length;
  const medianRatio = median(ratios);
  if (n < 2) {
    const ybar = n === 1 ? ys[0]! : 0;
    return { n, a: ybar, b: 0, r2: 0, sd: 0, medianRatio };
  }

  let xbar = 0;
  let ybar = 0;
  for (let i = 0; i < n; i++) {
    xbar += xs[i]!;
    ybar += ys[i]!;
  }
  xbar /= n;
  ybar /= n;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - xbar;
    sxx += dx * dx;
    sxy += dx * (ys[i]! - ybar);
  }
  const b = sxx === 0 ? 0 : sxy / sxx;
  const a = ybar - b * xbar;

  let sse = 0;
  let sst = 0;
  for (let i = 0; i < n; i++) {
    const residual = ys[i]! - (a + b * xs[i]!);
    sse += residual * residual;
    const centred = ys[i]! - ybar;
    sst += centred * centred;
  }
  const r2 = sst === 0 ? 0 : 1 - sse / sst;
  const sd = n > 2 ? Math.sqrt(sse / (n - 2)) : 0;
  return { n, a, b, r2, sd, medianRatio };
}

/** Whole days from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
function ageDays(listedAt: string | null, asOf: string): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Today's UTC date, the reference when no snapshot date is supplied. */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Project one protocol's value under `fit`: the fitted line at its TVL, the one-sigma band around it,
 * the growth and maturity tilts, the float share and the implied value. `asOf` is the age reference and
 * defaults to today.
 */
export function valueOf(protocol: ValueProtocol, fit: ValueFit, asOf: string = today()): ValueResult {
  const projected = protocol.tvl_usd > 0 ? Math.exp(fit.a + fit.b * Math.log(protocol.tvl_usd)) : 0;
  const bandLow = projected * Math.exp(-fit.sd);
  const bandHigh = projected * Math.exp(fit.sd);

  const growth = protocol.change_7d === null ? null : clamp(finite(protocol.change_7d, 0), -60, 120);
  const growthTilt = growth === null ? 1 : 1 + (0.5 * growth) / 100;

  const age = ageDays(protocol.listed_at, asOf);
  const ageForModel = age ?? 365;
  const maturityTilt = 0.70 + (0.30 * Math.min(Math.max(ageForModel, 0), 1095)) / 1095;

  const floatShare = FLOAT_SHARE;
  const implied = Math.max(1, Math.round(projected * growthTilt * maturityTilt * floatShare));

  return { projected, bandLow, bandHigh, growthTilt, maturityTilt, floatShare, implied };
}
