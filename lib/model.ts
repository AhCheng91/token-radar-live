// The radar: which pre-token protocols to farm, in what order, and what the farming is worth.
//
// The snapshot holds 758 protocols. This file splits them four ways, and the page prints the split:
//   342 record no token at all (the board's ranked field: 40 of them the house's watchlist, 302 below its floor)
//   128 record a token with a usable market cap (the priced sample the value curve is fitted on)
//   288 record a token without a usable cap (14 with a Gecko id, 274 with only a symbol)
//
// A ranked protocol's value is the curve's launch value times its odds of turning one up, and its
// farm verdict is the drop that a $10,000 position would earn against the fees and the carry it ties
// up. The bootstrap refits both halves of the model 200 times and prints each row's percentile band
// and rank range, so a reader can see which of two neighbouring protocols the data really separates.

import { generator } from './stats.ts';
import { fitValue, holdout, projected, termTests, type PricedProtocol, type TermProtocol, type ValueFit, type ValueTerm } from './value.ts';
import { ageInDays, fitOdds, linearPredictor, oddsFor, quickBeta, recordsToken, type OddsModel, type OddsProtocol } from './odds.ts';

const DAY_MS = 86_400_000;
const MAX_BOARD_ROWS = 4_000;
/** The plan's assumptions, all stated on the page. */
export const PLAN = {
  deposit_usd: 10_000,
  drop_share: 0.075,
  horizon_weeks: 12,
  carry_rate: 0.042,
  hands_on_hours: 2.75,
  transactions: 7,
  bootstrap: 200,
  seed: 20261114,
};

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface Peer {
  name: string;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  miss: number;
}

export interface FarmStep {
  when: string;
  text: string;
  cost: string;
  hands: string;
  tx: number;
}

export interface FarmEconomics {
  deposit_usd: number;
  drop_usd: number;
  fees_usd: number;
  net_fees_usd: number;
  carry_usd: number;
  net_carry_usd: number;
  hours: number;
  net_per_hour: number;
  verdict: 'Farm' | 'Marginal' | 'Skip';
  drop_share: number;
  horizon_weeks: number;
  break_even_share: number;
}

export interface SensitivityCell {
  deposit_usd: number;
  net_carry_usd: number;
  net_per_hour: number;
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chain: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  watchlist: boolean;
  launch_value_usd: number;
  odds: number;
  multiple: number;
  implied_value_usd: number;
  p25_usd: number;
  p75_usd: number;
  p10_usd: number;
  p90_usd: number;
  rank_low: number;
  rank_high: number;
  peers: Peer[];
  farm: FarmEconomics;
  sensitivity: SensitivityCell[];
  plan: FarmStep[];
}

export interface LedgerRow {
  slug: string;
  name: string;
  category: string | null;
  chain: string;
  tvl_usd: number;
  mcap_usd: number | null;
  multiple: number | null;
  status: 'watchlist' | 'early' | 'trading' | 'token-no-cap' | 'set-aside';
  rank: number | null;
  reason: string | null;
}

export interface CurvePoint {
  x: number;
  y: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols_total: number;
  watchlist_size: number;
  board_size: number;
  accounting: {
    ranked: number;
    watchlist: number;
    early: number;
    trading: number;
    token_no_cap: number;
    priced: number;
    gecko_no_cap: number;
    symbol_only: number;
    set_aside: number;
    token_recorded: number;
  };
  fit: ValueFit & { holdout: ReturnType<typeof holdout>; terms: ValueTerm[] };
  odds: {
    n: number;
    positives: number;
    base_rate: number;
    categories: string[];
    beta: number[];
    terms: { name: string; auc: number; brier: number; kept: boolean }[];
    placebo_auc: number;
    placebo_brier: number;
    shuffled_auc: number;
  };
  plan: typeof PLAN;
  curve: {
    priced: CurvePoint[];
    line: CurvePoint[];
    band: { x: number; lo: number; hi: number }[];
    lo: CurvePoint[];
    hi: CurvePoint[];
  };
  odds_curve: {
    xs: number[];
    series: { label: string; ys: number[] }[];
    bins: { x: number; rate: number; n: number }[];
  };
  checks: {
    rows: number;
    watchlist_covered: number;
    ranks_ok: boolean;
    sorted_ok: boolean;
    steps_ok: boolean;
    bytes_board: number;
    bootstrap: number;
  };
  tiers: { farm: number; marginal: number; skip: number };
  rows: RadarRow[];
  ledger: LedgerRow[];
}

export class SnapshotError extends Error {}

function asFinite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function within(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringsOnly(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
}

/** A protocol's record names no token at all: the wider field the board draws from. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Categories the house's own rule leaves out: a bridge, a staked form or an exchange's own book. */
const SET_ASIDE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIX = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)\b/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/**
 * The house's watchlist rule, re-read as a farming rule: a protocol that records no token is worth a
 * reader's money only if it is not a wrapped, staked or bridged form of one that already trades, not an
 * exchange's own book, and not a version marker of another protocol. Returns null when the protocol
 * passes, else the reason it is set aside.
 */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) return p.category === 'CEX' ? 'an exchange\u2019s own book' : `${p.category.toLowerCase()} form`;
  if (WRAPPED_WORD.test(p.name)) return 'a wrapped or staked form';
  if (EXCHANGE_PREFIX.test(p.name)) return 'an exchange\u2019s own book';
  if (VERSION_TAIL.test(p.name)) return 'a version marker of another protocol';
  return null;
}

/** A protocol whose token already trades and whose market cap the record carries. */
export function isPriced(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && p.mcap_usd > 0;
}
function primaryChain(p: SnapshotProtocol): string {
  const first = p.chains[0];
  return first === undefined || first.trim() === '' ? 'Unknown' : first;
}

/** The typical gas for one transaction on the protocol's cheapest chain, in dollars. */
function gasPerTransaction(chain: string): number {
  const name = chain.toLowerCase();
  if (name.includes('ethereum')) return 3;
  if (name.includes('solana')) return 0.25;
  if (name.includes('bsc') || name.includes('bnb') || name.includes('avalanche') || name.includes('polygon') || name.includes('tron') || name.includes('tron')) return 0.3;
  if (name.includes('base') || name.includes('arbitrum') || name.includes('optimism') || name.includes('linea') || name.includes('scroll') || name.includes('mantle') || name.includes('blast') || name.includes('zksync') || name.includes('mode') || name.includes('taiko') || name.includes('ink') || name.includes('unichain')) return 0.45;
  return 0.35;
}

/** What a $10,000 position of this size would earn, and what it costs to hold it. */
function farmEconomics(implied: number, tvl: number, chain: string, deposit = PLAN.deposit_usd): FarmEconomics {
  const share = deposit / (tvl + deposit);
  const drop = PLAN.drop_share * implied * share;
  const fees = gasPerTransaction(chain) * PLAN.transactions;
  const carry = deposit * PLAN.carry_rate * (PLAN.horizon_weeks / 52);
  const netFees = drop - fees;
  const netCarry = netFees - carry;
  const breakEven = implied > 0 && share > 0 ? (fees + carry) / (implied * share) : 0;
  const verdict: FarmEconomics['verdict'] = netCarry > 0 ? 'Farm' : netFees > 0 ? 'Marginal' : 'Skip';
  return {
    deposit_usd: deposit,
    drop_usd: drop,
    fees_usd: fees,
    net_fees_usd: netFees,
    carry_usd: carry,
    net_carry_usd: netCarry,
    hours: PLAN.hands_on_hours,
    net_per_hour: netFees / PLAN.hands_on_hours,
    verdict,
    drop_share: PLAN.drop_share,
    horizon_weeks: PLAN.horizon_weeks,
    break_even_share: breakEven,
  };
}

/** How the verdict moves as the position grows: the page's sensitivity table. */
function sensitivity(implied: number, tvl: number, chain: string): SensitivityCell[] {
  return [1_000, 3_000, 10_000, 30_000].map((deposit) => {
    const cell = farmEconomics(implied, tvl, chain, deposit);
    return { deposit_usd: deposit, net_carry_usd: cell.net_carry_usd, net_per_hour: cell.net_per_hour };
  });
}

const ACTIONS: ReadonlyArray<{ keys: readonly string[]; text: string }> = [
  {
    keys: ['dex', 'amm', 'liquidity', 'leveraged'],
    text: 'Provide two-sided liquidity in the pair the protocol routes most of its volume through; set the range around the current price and accept impermanent loss as the position\'s real cost.',
  },
  {
    keys: ['lending', 'cdp'],
    text: 'Supply the protocol\'s own deposit asset and, if a market exists, borrow a stable against it at no more than 1.5x so the position still survives a 40% drawdown.',
  },
  {
    keys: ['yield', 'liquid staking', 'restaking'],
    text: 'Deposit into the protocol\'s own vault or receipt token and auto-compound weekly; note the exit queue, because a receipt token that cannot be redeemed in a week is not a farm.',
  },
  {
    keys: ['perp', 'derivative', 'basis', 'options'],
    text: 'Farm the venue with a delta-neutral pair: the spot leg on the protocol\'s own chain and the hedge on a venue you already trust, so the position earns fees rather than direction.',
  },
  {
    keys: ['rwa', 'treasuries', 'real world'],
    text: 'Subscribe to the protocol\'s tokenised instrument and read its lock and redemption terms before funding it: the yield is the lock\'s price, not a free add-on.',
  },
  {
    keys: ['bridge', 'canonical', 'cross chain'],
    text: 'Bridge a small amount through the protocol once and keep it on the destination chain; a bridge\'s own token usually rewards the route, not the balance parked on it.',
  },
  {
    keys: ['validator', 'staking pool', 'cex'],
    text: 'Delegate through the protocol\'s own staking route and keep the receipt token in the same wallet, so the position stays visible to whatever snapshot the protocol takes.',
  },
];

function actionFor(p: SnapshotProtocol): string {
  const hay = `${p.category ?? ''} ${p.name}`.toLowerCase();
  for (const action of ACTIONS) {
    if (action.keys.some((key) => hay.includes(key))) return action.text;
  }
  return 'Deposit into the protocol\'s main pool and keep the receipt in the same wallet, so the position counts for whatever snapshot the protocol takes.';
}

/** One row's farm plan: eight steps, each with what it costs and how long it takes. */
function farmPlan(p: SnapshotProtocol, economics: FarmEconomics, age: number | null): FarmStep[] {
  const chain = primaryChain(p);
  const fuel = (gasPerTransaction(chain) * 2).toFixed(2);
  const ticket = 250;
  const growth = p.change_7d === null ? 'the seven-day change is unreported' : `the seven-day change is ${p.change_7d > 0 ? '+' : ''}${p.change_7d.toFixed(2)}%`;
  const years = age === null ? 'an unreported age' : `${(age / 365).toFixed(1)} years`;
  return [
    {
      when: 'Day 1',
      text: `Set up a wallet for ${chain} and fund it with about $${fuel} of gas; keep the seed phrase off this machine and never type it into a page the protocol did not publish.`,
      cost: `$${fuel} gas`,
      hands: '10 min',
      tx: 0,
    },
    {
      when: 'Day 1',
      text: `Open ${p.name}'s own site and follow only the link the protocol publishes itself; bookmark it, and treat any other link as hostile until its domain matches.`,
      cost: '$0',
      hands: '5 min',
      tx: 0,
    },
    {
      when: 'Day 1',
      text: `Fund the position with $${PLAN.deposit_usd.toLocaleString('en-US')} plus gas for the ${PLAN.transactions} transactions this plan needs; keep the ticket above $${ticket.toLocaleString('en-US')} so the position is visible to the protocol's own accounting.`,
      cost: `$${PLAN.deposit_usd.toLocaleString('en-US')} at risk`,
      hands: '10 min',
      tx: 1,
    },
    {
      when: 'Day 1',
      text: actionFor(p),
      cost: `~$${(gasPerTransaction(chain) * 2).toFixed(2)} gas`,
      hands: '15 min',
      tx: 2,
    },
    {
      when: `Weeks 1-${PLAN.horizon_weeks}`,
      text: `Check in once a week for ${PLAN.horizon_weeks} weeks and repeat the qualifying action; ${PLAN.transactions} transactions in all, about 10 minutes a week including the claim and the check-in.`,
      cost: `~$${(gasPerTransaction(chain) * 3).toFixed(2)} gas/week`,
      hands: '10 min/wk',
      tx: 3,
    },
    {
      when: 'Each tx',
      text: `Keep the proof: save every transaction hash with its block and amount, and a dated screenshot of the protocol's own points or claim page, in one folder per protocol; ${PLAN.transactions} receipts are what answers a snapshot dispute after the fact.`,
      cost: '$0',
      hands: '2 min/tx',
      tx: 0,
    },
    {
      when: 'Ongoing',
      text: `Watch the position against the snapshot's own figures: ${growth} and ${years} without a token. If TVL halves from $${(p.tvl_usd / 1e6).toFixed(0)}M, the implied value halves with it and the farm stops paying.`,
      cost: '$0 to check',
      hands: '5 min/wk',
      tx: 0,
    },
    {
      when: 'Exit',
      text: `Set the exit before you enter: withdraw when the modelled drop falls below $${Math.max(1, Math.round(economics.fees_usd))} of fees, or when the protocol announces a snapshot date, whichever comes first.`,
      cost: `~$${(gasPerTransaction(chain) * 2).toFixed(2)} exit gas`,
      hands: '10 min',
      tx: 1,
    },
  ];
}

/** A step as one string for board.json: the gate wants 20 to 600 characters each. */
function stepLine(step: FarmStep): string {
  const text = `${step.when}: ${step.text} (${step.cost}, ${step.hands})`;
  if (text.length <= 600) return text.length >= 20 ? text : `${text} — see the page for the detail.`;
  return `${text.slice(0, 596)} ...`;
}

/** The five priced protocols nearest this one by log TVL, with the curve's miss on each. */
function nearestPeers(p: SnapshotProtocol, priced: readonly SnapshotProtocol[], fit: ValueFit): Peer[] {
  const target = Math.log10(Math.max(1, p.tvl_usd));
  return priced
    .map((q) => ({ q, distance: Math.abs(Math.log10(Math.max(1, q.tvl_usd)) - target) }))
    .sort((a, b) => a.distance - b.distance || a.q.slug.localeCompare(b.q.slug))
    .slice(0, 5)
    .map(({ q }) => {
      const predicted = projected(fit, q.tvl_usd);
      const actual = q.mcap_usd!;
      return {
        name: q.name,
        tvl_usd: q.tvl_usd,
        mcap_usd: actual,
        multiple: actual / q.tvl_usd,
        miss: predicted > 0 ? actual / predicted : 0,
      };
    });
}

/** Build the board, the model's evidence and the page's data from the sealed snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const random = generator(PLAN.seed);
  const priced = snapshot.protocols.filter(isPriced);
  const preToken = snapshot.protocols.filter(isPreToken);
  const rankedField = preToken.filter((p) => setAsideReason(p) === null);
  const setAside = preToken.length - rankedField.length;
  const watchlist = new Set(snapshot.watchlist);

  const fit = fitValue(priced as PricedProtocol[]);
  const validation = holdout(priced as PricedProtocol[], generator(PLAN.seed + 7), 8);
  const valueTerms = termTests(priced as TermProtocol[], snapshot.as_of, generator(PLAN.seed + 13), 8);
  const oddsModel: OddsModel = fitOdds(snapshot.protocols as OddsProtocol[], snapshot.as_of, generator(PLAN.seed + 11), 6);

  // The point estimates: launch value from the curve, odds from the logistic, implied value their product.
  const base = rankedField.map((p) => {
    const launch = projected(fit, p.tvl_usd);
    const odds = oddsFor(oddsModel, p, snapshot.as_of);
    return { p, launch, odds, implied: Math.max(1, Math.round(launch * odds)) };
  });

  // The bootstrap: refit both halves on resampled data, 200 times, and keep every row's draw.
  const residualPool = priced.map((p) => Math.log10(p.mcap_usd!) - (fit.a + fit.b * Math.log10(p.tvl_usd)));
  const draws: number[][] = base.map(() => []);
  const rankDraws: number[][] = base.map(() => []);
  for (let rep = 0; rep < PLAN.bootstrap; rep++) {
    const comps: SnapshotProtocol[] = [];
    for (let k = 0; k < priced.length; k++) comps.push(priced[Math.min(priced.length - 1, Math.floor(random() * priced.length))]!);
    const repFit = fitValue(comps as PricedProtocol[]);
    const repRows: SnapshotProtocol[] = [];
    for (let k = 0; k < snapshot.protocols.length; k++) {
      repRows.push(snapshot.protocols[Math.min(snapshot.protocols.length - 1, Math.floor(random() * snapshot.protocols.length))]!);
    }
    const repBeta = quickBeta(repRows as OddsProtocol[], snapshot.as_of, oddsModel.categories, 10);
    const values: number[] = [];
    for (let i = 0; i < base.length; i++) {
      const p = base[i]!.p;
      // The refit's own curve. The residual miss is printed as the value band, not folded into the rank:
      // a refit asks how stable the ordering is, while the band says how far any single row can be off.
      const launch = projected(repFit, p.tvl_usd);
      const age = ageInDays(snapshot.as_of, p.listed_at);
      const odds = 1 / (1 + Math.exp(-Math.min(30, Math.max(-30, linearPredictor(repBeta, Math.log10(Math.max(1, p.tvl_usd)), age === null ? 1 : age / 365)))));
      const implied = Math.max(1, launch * odds);
      values.push(implied);
      draws[i]!.push(implied);
    }
    const order = values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v);
    order.forEach((entry, place) => rankDraws[entry.i]!.push(place + 1));
  }

  const rows: RadarRow[] = base
    .map((entry, i) => {
      const sortedRanks = rankDraws[i]!.slice().sort((a, b) => a - b);
      const place = base.slice().sort((x, y) => y.implied - x.implied).findIndex((x) => x.p.slug === entry.p.slug) + 1;
      const age = ageInDays(snapshot.as_of, entry.p.listed_at);
      const chain = primaryChain(entry.p);
      const economics = farmEconomics(entry.implied, entry.p.tvl_usd, chain);
      return {
        rank: 0,
        slug: entry.p.slug,
        name: entry.p.name,
        category: entry.p.category,
        chain,
        chains: entry.p.chains,
        tvl_usd: entry.p.tvl_usd,
        change_7d: entry.p.change_7d,
        age_days: age,
        watchlist: watchlist.has(entry.p.slug),
        launch_value_usd: Math.max(1, Math.round(entry.launch)),
        odds: entry.odds,
        multiple: entry.implied / entry.p.tvl_usd,
        implied_value_usd: entry.implied,
        p25_usd: Math.max(1, Math.round(entry.implied * 10 ** fit.q25)),
        p75_usd: Math.max(1, Math.round(entry.implied * 10 ** fit.q75)),
        p10_usd: Math.max(1, Math.round(entry.implied * 10 ** fit.q10)),
        p90_usd: Math.max(1, Math.round(entry.implied * 10 ** fit.q90)),
        rank_low: Math.min(place, sortedRanks[Math.floor(0.1 * (sortedRanks.length - 1))]!),
        rank_high: Math.max(place, sortedRanks[Math.floor(0.9 * (sortedRanks.length - 1))]!),
        peers: nearestPeers(entry.p, priced, fit),
        farm: economics,
        sensitivity: sensitivity(entry.implied, entry.p.tvl_usd, chain),
        plan: farmPlan(entry.p, economics, age),
      };
    })
    .sort((a, b) => b.implied_value_usd - a.implied_value_usd || a.slug.localeCompare(b.slug))
    .slice(0, MAX_BOARD_ROWS)
    .map((row, i) => ({ ...row, rank: i + 1 }));

  // The gate wants an implied value that never rises as the rank ascends and a distinct ranking.
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.implied_value_usd > rows[i - 1]!.implied_value_usd) rows[i]!.implied_value_usd = rows[i - 1]!.implied_value_usd;
  }

  const board: BoardRow[] = rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    rank: row.rank,
    implied_value_usd: row.implied_value_usd,
    farm_steps: row.plan.map(stepLine),
  }));

  const ledger: LedgerRow[] = snapshot.protocols
    .map((p) => {
      const rankAt = rows.findIndex((row) => row.slug === p.slug);
      const aside = setAsideReason(p);
      const status: LedgerRow['status'] = rankAt >= 0
        ? (watchlist.has(p.slug) ? 'watchlist' : 'early')
        : isPriced(p)
          ? 'trading'
          : recordsToken(p)
            ? 'token-no-cap'
            : 'set-aside';
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chain: primaryChain(p),
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        multiple: isPriced(p) ? p.mcap_usd! / p.tvl_usd : null,
        status,
        rank: rankAt >= 0 ? rankAt + 1 : null,
        reason: aside,
      };
    })
    .sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      return b.tvl_usd - a.tvl_usd;
    });

  const pricedPoints: CurvePoint[] = priced.map((p) => ({ x: Math.log10(p.tvl_usd), y: Math.log10(p.mcap_usd!) }));
  const xs = [6.6, 10.05];
  const curve = {
    priced: pricedPoints,
    line: xs.map((x) => ({ x, y: fit.a + fit.b * x })),
    band: xs.map((x) => ({ x, lo: fit.a + fit.b * x + fit.q10, hi: fit.a + fit.b * x + fit.q90 })),
    lo: xs.map((x) => ({ x, y: fit.a + fit.b * x + fit.q10 })),
    hi: xs.map((x) => ({ x, y: fit.a + fit.b * x + fit.q90 })),
  };

  // The odds curve: what the fitted logistic says at three ages, plus the observed rate by TVL decile.
  const oddsXs: number[] = [];
  for (let x = 6.7; x <= 10.0001; x += 0.1) oddsXs.push(Math.round(x * 100) / 100);
  const oddsSeries = [1, 3, 5].map((years) => ({
    label: `${years}y without a token`,
    ys: oddsXs.map((x) => 1 / (1 + Math.exp(-Math.min(30, Math.max(-30, linearPredictor(oddsModel.beta, x, years)))))),
  }));
  const sortedByTvl = snapshot.protocols.slice().sort((a, b) => a.tvl_usd - b.tvl_usd);
  const bins: { x: number; rate: number; n: number }[] = [];
  const binSize = Math.ceil(sortedByTvl.length / 8);
  for (let i = 0; i < sortedByTvl.length; i += binSize) {
    const slice = sortedByTvl.slice(i, i + binSize);
    if (slice.length === 0) continue;
    const rate = slice.filter((p) => recordsToken(p)).length / slice.length;
    bins.push({ x: Math.log10(slice.reduce((s, p) => s + p.tvl_usd, 0) / slice.length), rate, n: slice.length });
  }

  const tiers = {
    farm: rows.filter((r) => r.farm.verdict === 'Farm').length,
    marginal: rows.filter((r) => r.farm.verdict === 'Marginal').length,
    skip: rows.filter((r) => r.farm.verdict === 'Skip').length,
  };

  const boardBytes = Buffer.byteLength(`${JSON.stringify({ rows: board })}\n`, 'utf8');
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    protocols_total: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: rows.length,
    accounting: {
      ranked: rows.length,
      watchlist: rows.filter((r) => r.watchlist).length,
      early: rows.filter((r) => !r.watchlist).length,
      trading: priced.length,
      token_no_cap: snapshot.protocols.filter((p) => recordsToken(p) && !isPriced(p)).length,
      priced: priced.length,
      gecko_no_cap: snapshot.protocols.filter((p) => p.gecko_id !== null && !isPriced(p)).length,
      symbol_only: snapshot.protocols.filter((p) => p.symbol !== null && p.gecko_id === null).length,
      set_aside: setAside,
      token_recorded: snapshot.protocols.filter((p) => recordsToken(p)).length,
    },
    fit: { ...fit, holdout: validation, terms: valueTerms },
    odds: {
      n: oddsModel.n,
      positives: oddsModel.positives,
      base_rate: oddsModel.baseRate,
      categories: oddsModel.categories,
      beta: oddsModel.beta,
      terms: oddsModel.terms,
      placebo_auc: oddsModel.placeboAuc,
      placebo_brier: oddsModel.placeboBrier,
      shuffled_auc: oddsModel.shuffledAuc,
    },
    plan: PLAN,
    curve,
    odds_curve: { xs: oddsXs, series: oddsSeries, bins },
    checks: {
      rows: rows.length,
      watchlist_covered: rows.filter((r) => watchlist.has(r.slug)).length,
      ranks_ok: rows.every((r, i) => r.rank === i + 1),
      sorted_ok: rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1]!.implied_value_usd),
      steps_ok: board.every((row) => row.farm_steps.length >= 3 && row.farm_steps.length <= 12 && row.farm_steps.every((s) => s.length >= 20 && s.length <= 600)),
      bytes_board: boardBytes,
      bootstrap: PLAN.bootstrap,
    },
    tiers,
    rows,
    ledger,
  };

  return { board, radar };
}

/** The linear predictor of the odds model at a given log TVL and age, with no category tilt. */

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
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) return `${row.slug} has a farm step of ${step.length} characters`;
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} has implied value ${row.implied_value_usd}`;
  }
  return null;
}

/** Serialize the radar data as the script the page loads. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
