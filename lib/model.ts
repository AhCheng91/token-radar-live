// The radar's scoring core. It turns the sealed snapshot into a ranked board of protocols that record no
// token, plus the separate view of protocols whose token already trades. Every number comes from the
// snapshot's own fields; no protocol name gets a special case.
//
// A protocol belongs on the ranked board when it records no token at all (market cap, CoinGecko id and
// symbol are all absent). The watchlist is the floor and is always covered; any leftover capacity is
// filled with the largest pre-token protocols that sit below the floor, which is what the early radar is
// for. The projection itself lives in lib/value.ts; this module only prepares inputs, ranks and shapes.

import { FLOAT_SHARE, fitValue, valueOf, type ValueFit } from './value.ts';

/** One protocol exactly as the sealed input records it. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole sealed snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The knobs the page quotes and a model sandbox may override. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

/** The model actually used for this board. */
export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The constants together with the fitted line and float share the page displays. */
export interface FittedModel extends ModelConstants {
  fit: { n: number; a: number; b: number; r2: number; sd: number };
  float_share: number;
}

export const MODEL_VERSION = 'fitted-loglog-1';

/** How many below-floor protocols the early radar may add. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the market view carries. */
export const LIVE_ROWS = 24;

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  projected: number;
  band_low: number;
  band_high: number;
  float_share: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The lean row the page reads from data.js. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  projected: number;
  band_low: number;
  band_high: number;
  float_share: number;
  growth_multiplier: number;
  maturity_multiplier: number;
}

/** A live-token protocol, shown for context and never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything data.js publishes to the dashboard. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: FittedModel;
  model_version: string;
  fit: ValueFit;
  protocols_total: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Raised when the snapshot text cannot be read as the document the radar expects. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const MAX_BOARD_ROWS = 200;
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A finite number, else the fallback. */
function asFinite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A number held between lo and hi. */
function within(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Round to four decimal places. */
function fourPlaces(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** A plain object, not an array and not null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A string when the value is one, else null. */
function textOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** A finite number when the value is one, else null. */
function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Only the strings from an array; anything else is an empty list. */
function stringsOnly(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** Whole days from the listing date to the snapshot date, never negative. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

/** True when the protocol's record carries no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** True when the protocol is a plausible pre-launch subject: no token, not a CEX, not a versioned copy. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSION_TAIL.test(p.name);
}

/** The first chain the protocol runs on, for a farm step's wording. */
function primaryChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The capital a farm step suggests for a protocol of this size. */
function ticketFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long a farm position should be held, by protocol age. */
function holdWindow(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

type ActionMaker = (name: string, chain: string, capital: number) => string;

/** Ordered rules: the first category keyword that matches decides the step. */
const ACTION_RULES: ReadonlyArray<{ keys: readonly string[]; build: ActionMaker }> = [
  {
    keys: ['lend', 'cdp', 'collateral'],
    build: (name, chain, capital) => `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`,
  },
  {
    keys: ['dex', 'yield', 'leveraged farm'],
    build: (name, chain, capital) => `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`,
  },
  {
    keys: ['bridge'],
    build: (name, chain, capital) => `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`,
  },
  {
    keys: ['staking', 'restak'],
    build: (name, chain, capital) => `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`,
  },
  {
    keys: ['perpetual', 'derivative'],
    build: (name, chain, capital) => `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`,
  },
  {
    keys: ['prediction'],
    build: (name, _chain, capital) => `Fund $${capital} and place one market position on ${name}.`,
  },
  {
    keys: ['curator', 'allocator'],
    build: (name, chain, capital) => `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`,
  },
  {
    keys: ['stable'],
    build: (name, chain, capital) => `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`,
  },
  {
    keys: ['rwa'],
    build: (name, chain, capital) => `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`,
  },
  {
    keys: ['insurance'],
    build: (name, chain, capital) => `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`,
  },
];

/** The category-specific middle step of a farm plan. */
function categoryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const bucket = (p.category ?? '').toLowerCase();
  for (const rule of ACTION_RULES) {
    if (rule.keys.some((key) => bucket.includes(key))) return rule.build(p.name, chain, capital);
  }
  return `Deposit $${capital} of USDC into ${p.name} on ${chain} and keep the position open.`;
}

/** Trim a step and keep it inside the gate's 20..600 character window. */
export function stepText(text: string): string {
  let trimmed = text.trim();
  if (trimmed.length > 600) trimmed = `${trimmed.slice(0, 596)}...`;
  if (trimmed.length < 20) trimmed = `${trimmed} Add this to your farm log.`;
  return trimmed;
}

/** Six concrete steps for farming a protocol, each within the gate's limits. */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = primaryChain(p);
  const capital = ticketFor(p);
  const gas = capital >= 150 ? 8 : 4;
  const reserve = Math.max(10, Math.round(capital * 0.2));
  const hold = holdWindow(age);

  const raw = [
    `Create a fresh wallet for this farm, fund it with $${gas + 3} of gas on ${chain}, and keep the recovery phrase offline. Cost: $${gas + 3}. Time: 10 minutes.`,
    `Size the position at $${capital}: approve ${p.name} to move that much USDC on ${chain} and keep $${reserve} in reserve for fees. Cost: $${gas} of gas. Time: 10 minutes.`,
    `${categoryAction(p, capital, chain)} Cost: $${gas} of gas. Time: 15 minutes.`,
    `Hold the position for at least ${hold} days and make one qualifying action each week so the activity lands in more than one snapshot. Cost: $2 of gas a week. Time: ${hold} days.`,
    `Treat the $${capital} as at risk: check ${p.name}'s audits and contract address on ${chain}, and never add funds you cannot afford to lose. Cost: $0 to check. Time: 20 minutes.`,
    `Watch ${p.name}'s official channels for a launch, snapshot or claim page, and claim only from the link the protocol publishes. Cost: $0 to watch. Time: 5 minutes a week.`,
  ];

  return raw.map(stepText);
}

/** The seven-day change used in the model, held inside its floor and cap. */
function growthReading(change7d: number | null, model: ModelConstants): number {
  return within(asFinite(change7d, 0), model.growth_floor, model.growth_cap);
}

/** Build the ranked board: the watchlist first, then the largest below-floor pre-token protocols. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL, fit: ValueFit = fitValue(snapshot.protocols)): BoardRow[] {
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));

  const picked = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const found = bySlug.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }

  const earlySlots = Math.max(0, Math.min(EARLY_ROWS, MAX_BOARD_ROWS - picked.size));
  const earlyPool = snapshot.protocols
    .filter((p) => !picked.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((x, y) => y.tvl_usd - x.tvl_usd || (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0))
    .slice(0, earlySlots);
  for (const p of earlyPool) picked.set(p.slug, p);

  const entries = [...picked.values()].map((p) => ({
    p,
    age: ageDays(snapshot.as_of, p.listed_at),
    value: valueOf(p, fit, snapshot.as_of),
  }));
  entries.sort((x, y) => y.value.implied - x.value.implied || (x.p.slug < y.p.slug ? -1 : x.p.slug > y.p.slug ? 1 : 0));

  return entries.map((entry, index) => {
    const p = entry.p;
    return {
      rank: index + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      age_days: entry.age,
      implied_value_usd: entry.value.implied,
      projected: entry.value.projected,
      band_low: entry.value.bandLow,
      band_high: entry.value.bandHigh,
      float_share: entry.value.floatShare,
      model: {
        base_multiple: model.base_multiple,
        growth_pct: growthReading(p.change_7d, model),
        growth_multiplier: fourPlaces(entry.value.growthTilt),
        maturity_multiplier: fourPlaces(entry.value.maturityTilt),
        age_days: entry.age,
      },
      farm_steps: farmSteps(p, entry.age),
    };
  });
}

/** The largest live-token protocols, kept apart from the ranked board. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((x, y) => (y.mcap_usd ?? 0) - (x.mcap_usd ?? 0) || y.tvl_usd - x.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Drop a board row down to the fields the page reads. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    projected: row.projected,
    band_low: row.band_low,
    band_high: row.band_high,
    float_share: row.float_share,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
  };
}

/** Build the board and everything the dashboard needs from one snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const fit = fitValue(snapshot.protocols);
  const board = buildBoard(snapshot, model, fit);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: {
      ...model,
      fit: { n: fit.n, a: fit.a, b: fit.b, r2: fit.r2, sd: fit.sd },
      float_share: FLOAT_SHARE,
    },
    model_version: MODEL_VERSION,
    fit,
    protocols_total: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((row) => !watchlist.has(row.slug)).length,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };

  return { board, radar };
}

/** Parse and validate the sealed snapshot text. */
export function parseSnapshot(text: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (!isRecord(parsed)) throw new SnapshotError('snapshot.json is not a JSON object');

  const doc = parsed;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof doc.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(doc.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');

  const protocols = doc.protocols.map((item, index) => {
    if (!isRecord(item)) throw new SnapshotError(`snapshot.json's protocol ${index} is not an object`);
    if (typeof item.slug !== 'string' || typeof item.name !== 'string' || typeof item.tvl_usd !== 'number' || !Number.isFinite(item.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${index} lacks a slug, a name or a TVL`);
    }
    return {
      slug: item.slug,
      name: item.name,
      category: textOrNull(item.category),
      chains: stringsOnly(item.chains),
      tvl_usd: item.tvl_usd,
      change_7d: numberOrNull(item.change_7d),
      mcap_usd: numberOrNull(item.mcap_usd),
      listed_at: textOrNull(item.listed_at),
      gecko_id: textOrNull(item.gecko_id),
      symbol: textOrNull(item.symbol),
    };
  });

  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

/** Check the board against the gate's rules, returning the first problem or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const present = new Set(board.map((row) => row.slug));
  const uncovered = snapshot.watchlist.filter((slug) => !present.has(slug));
  if (uncovered.length > 0) {
    return `the board misses ${uncovered.length} watchlist slug${uncovered.length === 1 ? '' : 's'}: ${uncovered.slice(0, 5).join(', ')}`;
  }

  const order = board.map((row) => row.rank).sort((x, y) => x - y);
  for (let slot = 0; slot < order.length; slot++) {
    if (order[slot] !== slot + 1) return `rank ${slot + 1} is ${order[slot]}`;
  }

  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied value`;
    }
  }

  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}`;
  }

  for (const row of board) {
    if (row.farm_steps.length < 4 || row.farm_steps.length > 7) {
      return `${row.slug} has ${row.farm_steps.length} farm steps`;
    }
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) return `${row.slug} has a farm step of ${step.length} characters`;
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `${row.slug} has implied value ${row.implied_value_usd}`;
    }
  }

  return null;
}

/** Serialize the radar data as the script the page loads. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
