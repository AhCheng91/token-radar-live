// Parse the DefiLlama snapshot and split its protocols into the board's disjoint groups.

export type Protocol = {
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
};

export type Snapshot = {
  asOf: string;
  source: string;
  floorUsd: number;
  protocols: Protocol[];
  watchlist: string[];
};

export function parseSnapshot(text: string): Snapshot {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`snapshot is not valid JSON: ${(err as Error).message}`);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('snapshot must be a JSON object');
  }

  const required = ['as_of', 'source', 'floor_usd', 'protocols', 'watchlist'];
  for (const key of required) {
    if (!(key in raw)) throw new Error(`snapshot is missing required field "${key}"`);
  }
  if (typeof raw.as_of !== 'string') throw new Error('snapshot field "as_of" must be a string');
  if (typeof raw.source !== 'string') throw new Error('snapshot field "source" must be a string');
  if (typeof raw.floor_usd !== 'number' || !Number.isFinite(raw.floor_usd)) {
    throw new Error('snapshot field "floor_usd" must be a finite number');
  }
  if (!Array.isArray(raw.protocols)) throw new Error('snapshot field "protocols" must be an array');
  if (!Array.isArray(raw.watchlist)) throw new Error('snapshot field "watchlist" must be an array');

  const protocols: Protocol[] = raw.protocols.map((p: any, i: number) => {
    if (p === null || typeof p !== 'object' || Array.isArray(p)) {
      throw new Error(`protocol at index ${i} is not an object`);
    }
    if (typeof p.slug !== 'string' || p.slug.length === 0) {
      throw new Error(`protocol at index ${i} has no slug`);
    }
    return p as Protocol;
  });

  const watchlist: string[] = raw.watchlist.map((s: any, i: number) => {
    if (typeof s !== 'string' || s.length === 0) {
      throw new Error(`watchlist entry at index ${i} is not a slug string`);
    }
    return s;
  });

  return {
    asOf: raw.as_of,
    source: raw.source,
    floorUsd: raw.floor_usd,
    protocols,
    watchlist,
  };
}

// DefiLlama writes 0 or -1 for "no cap", so only a positive number is a real market cap.
export function hasCap(p: Protocol): boolean {
  return typeof p.mcap_usd === 'number' && p.mcap_usd > 0;
}

export type Partition = {
  priced: Protocol[];
  noCapToken: Protocol[];
  setAside: Protocol[];
  ranked: Protocol[];
  watchlist: Protocol[];
  counts: {
    protocols: number;
    priced: number;
    noCapToken: number;
    setAside: number;
    ranked: number;
    watchlist: number;
    belowFloor: number;
    tokenRecords: number;
  };
};

// One pass, four disjoint buckets: priced comps, token records without a usable cap,
// no-token protocols set aside, and the ranked pre-token protocols (watchlist included).
export function partition(snapshot: Snapshot): Partition {
  const priced: Protocol[] = [];
  const noCapToken: Protocol[] = [];
  const rest: Protocol[] = [];

  for (const p of snapshot.protocols) {
    if (hasCap(p) && p.tvl_usd >= 1_000_000) {
      priced.push(p);
    } else if (!hasCap(p) && (p.gecko_id !== null || p.symbol !== null)) {
      noCapToken.push(p);
    } else {
      rest.push(p);
    }
  }

  const onWatchlist = new Set(snapshot.watchlist);
  const setAside: Protocol[] = [];
  const ranked: Protocol[] = [];

  for (const p of rest) {
    if (onWatchlist.has(p.slug)) {
      ranked.push(p);
    } else if (p.tvl_usd >= snapshot.floorUsd) {
      setAside.push(p);
    } else {
      ranked.push(p);
    }
  }

  const watchlist = ranked.filter((p) => onWatchlist.has(p.slug));
  const belowFloor = ranked.filter((p) => p.tvl_usd < snapshot.floorUsd);

  return {
    priced,
    noCapToken,
    setAside,
    ranked,
    watchlist,
    counts: {
      protocols: snapshot.protocols.length,
      priced: priced.length,
      noCapToken: noCapToken.length,
      setAside: setAside.length,
      ranked: ranked.length,
      watchlist: watchlist.length,
      belowFloor: belowFloor.length,
      tokenRecords: priced.length + noCapToken.length,
    },
  };
}
