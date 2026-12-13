import type { Protocol } from './snapshot.ts';

export type FarmStep = { text: string; costUsd: number; minutes: number };
export type FarmPlan = { steps: FarmStep[]; costUsd: number; minutes: number; positionUsd: number; entryGasUsd: number; exitGasUsd: number; expectedDropUsd: number; slippageUsd: number; carryUsd: number; netUsd: number; netAfterCarryUsd: number; netPerHourUsd: number; verdict: 'FARM' | 'THIN' | 'SKIP'; perTxUsd: number; gasTier: 'high' | 'mid' | 'low' };

export function gasTier(chains: string[]): { tier: 'high' | 'mid' | 'low'; perTxUsd: number } {
  const chain = chains[0] ?? '';
  if (['Ethereum','Arbitrum','Base','Optimism','Polygon zkEVM'].includes(chain)) return { tier: 'high', perTxUsd: 8 };
  if (['Solana','Sui','Aptos','TON','Near','Starknet'].includes(chain)) return { tier: 'low', perTxUsd: 0.02 };
  return { tier: 'mid', perTxUsd: 0.6 };
}

function family(category: string | null): string {
  if (['Lending','Uncollateralized Lending','CDP','Collateral Management'].includes(category ?? '')) return 'lend';
  if (['Dexs','DEX Aggregator','AMM'].includes(category ?? '')) return 'dex';
  if (['Yield','Yield Aggregator','Vaults','Leveraged Farming','Farm'].includes(category ?? '')) return 'vault';
  if (['RWA','Treasury','Tokenized'].includes(category ?? '')) return 'rwa';
  if (['Liquid Staking','Liquid Restaking','Restaking','Staking','Staking Pool'].includes(category ?? '')) return 'stake';
  if (['Perp','Derivatives','Options','Perpetuals'].includes(category ?? '')) return 'perp';
  return 'generic';
}

// Each step must carry its dollar cost and its minutes inside the text, so the
// ladders below are built with those numbers interpolated, never appended later.
function step(text: string, costUsd: number, minutes: number): FarmStep {
  return { text, costUsd, minutes };
}

function lendSteps(name: string, chain: string, tvl: string, tx: number): FarmStep[] {
  const g = (n: number) => `$${(tx * n).toFixed(2)}`;
  return [
    step(`Supply $2,500 of the supported asset to ${name} on ${chain}; the protocol reports TVL ${tvl}. One approval plus one deposit cost ${g(2)} and take about 9 minutes.`, tx * 2, 9),
    step(`Borrow 40–50% of that collateral value on ${name}, and watch the health factor — keep it above 1.6, especially after sharp moves. The borrow costs ${g(1)} and 6 minutes.`, tx, 6),
    step(`Redeposit the borrowed funds into a second ${name} market only if the protocol shows one for the asset; skip this step when it does not. This costs ${g(1)} and 7 minutes.`, tx, 7),
    step(`Every 14 days, compare the ${name} borrow rate with rival markets and repay part of the debt if it has risen; the review itself costs $0.00 and 5 minutes.`, 0, 5),
    step(`Claim the rewards ${name} displays and compound them into the supply side when the amount clears the gas: ${g(2)} and 6 minutes each round.`, tx * 2, 6),
    step(`Exit ${name} on ${chain}: repay the debt, withdraw the collateral and unwrap it — three transactions costing ${g(3)} in total, about 12 minutes.`, tx * 3, 12),
  ];
}

function dexSteps(name: string, chain: string, tvl: string, tx: number): FarmStep[] {
  const g = (n: number) => `$${(tx * n).toFixed(2)}`;
  return [
    step(`On ${chain}, approve both tokens and add $2,500 to ${name} (TVL ${tvl}), split 50/50 inside the range or fee tier the pool page displays; two transactions, ${g(2)}, 10 minutes.`, tx * 2, 10),
    step(`Open your ${name} position page and note the pool share it prints, so later changes are obvious against that baseline; no transaction, $0.00, 4 minutes.`, 0, 4),
    step(`Collect the fees your ${name} position accrues once a week — a weekly claim of ${g(1)} and 5 minutes keeps the rewards from sitting idle.`, tx, 5),
    step(`Compound the collected fees back into the ${name} position whenever the amount is worth more than the ${g(1)} gas, about 6 minutes of work.`, tx, 6),
    step(`When the price leaves the range you set on ${name}, pull the position and re-enter centred on the new price; that rebalance costs ${g(2)} and 8 minutes.`, tx * 2, 8),
    step(`Exit ${name} on ${chain}: withdraw both sides of the position and unwrap the proceeds, two transactions at ${g(2)} total, roughly 10 minutes.`, tx * 2, 10),
  ];
}

function vaultSteps(name: string, chain: string, tvl: string, tx: number): FarmStep[] {
  const g = (n: number) => `$${(tx * n).toFixed(2)}`;
  return [
    step(`Deposit $2,500 into the ${name} vault on ${chain}, which reports TVL ${tvl}; an approval plus the deposit cost ${g(2)} and 8 minutes.`, tx * 2, 8),
    step(`Before leaving the page, read the yield ${name} prints together with its lock-up or notice period, and write both down: $0.00, 5 minutes.`, 0, 5),
    step(`Every 7 days, compound or claim the rewards the ${name} vault shows, at ${g(1)} and 6 minutes per round.`, tx, 6),
    step(`Once a month, review the ${name} terms — fees, strategy and lock-up — and decide whether the vault still fits; the review costs $0.00 and 5 minutes.`, 0, 5),
    step(`Exit ${name} inside its withdrawal window: request the withdrawal, wait out any notice period, then withdraw — two transactions at ${g(2)} and 10 minutes.`, tx * 2, 10),
    step(`Keep the ${name} announcement channel open between monthly reviews in case terms change early; reading it costs $0.00 and 3 minutes.`, 0, 3),
  ];
}

function rwaSteps(name: string, chain: string, tvl: string, tx: number): FarmStep[] {
  const g = (n: number) => `$${(tx * n).toFixed(2)}`;
  return [
    step(`Subscribe $2,500 to the ${name} product on ${chain} (reported TVL ${tvl}); the approval and subscription cost ${g(2)} and take 8 minutes.`, tx * 2, 8),
    step(`Read the stated yield and the notice period ${name} publishes, and save a copy of the terms page before funding: $0.00, 6 minutes.`, 0, 6),
    step(`Claim the distribution ${name} pays on its published cadence and redeploy it; each claim costs ${g(1)} and 5 minutes.`, tx, 5),
    step(`Review the ${name} terms once a month — rate, custody and redemption window — for any change; this costs $0.00 and 5 minutes.`, 0, 5),
    step(`Exit ${name} within its stated withdrawal window: submit the redemption and then withdraw, two transactions at ${g(2)} and 10 minutes.`, tx * 2, 10),
  ];
}

function stakeSteps(name: string, chain: string, tvl: string, tx: number): FarmStep[] {
  const g = (n: number) => `$${(tx * n).toFixed(2)}`;
  return [
    step(`Acquire $2,500 of the staking asset and stake it with ${name} on ${chain} (TVL ${tvl}); before confirming, note the unbonding period and the operator field — two transactions, ${g(2)}, 10 minutes.`, tx * 2, 10),
    step(`Every week, claim the staking rewards ${name} shows for your position; each claim is ${g(1)} and 5 minutes.`, tx, 5),
    step(`Restake the claimed amount on ${name} whenever it clears the ${g(1)} gas cost, about 6 minutes of work.`, tx, 6),
    step(`Once a month, review the operator's uptime and commission on ${name} and switch if either deteriorates; the review costs $0.00 and 5 minutes.`, 0, 5),
    step(`Exit ${name}: unstake, wait out the full unbonding period, then withdraw — two transactions at ${g(2)} total and 12 minutes of active time.`, tx * 2, 12),
  ];
}

function perpSteps(name: string, chain: string, tvl: string, tx: number): FarmStep[] {
  const g = (n: number) => `$${(tx * n).toFixed(2)}`;
  return [
    step(`Deposit $2,500 of margin into ${name} on ${chain} (TVL ${tvl}) and read the maximum leverage it offers before trading; one deposit costs ${g(1)} and 8 minutes.`, tx, 8),
    step(`Open a small hedged position on ${name} sized so a 10% adverse move stays inside your margin; opening costs ${g(1)} and 7 minutes.`, tx, 7),
    step(`Check the funding rate ${name} prints every 8 hours at first, then daily, since funding decides whether the hedge pays or costs; $0.00, 4 minutes per check.`, 0, 4),
    step(`Claim any funding credits or reward balances ${name} shows for the account: ${g(1)} and 5 minutes.`, tx, 5),
    step(`Add margin to the ${name} position if the maintenance buffer thins below a third; a top-up costs ${g(1)} and 5 minutes.`, tx, 5),
    step(`Exit ${name} on ${chain}: close the position and withdraw the margin, two transactions at ${g(2)} total, about 9 minutes.`, tx * 2, 9),
  ];
}

function genericSteps(name: string, chain: string, tvl: string, tx: number): FarmStep[] {
  const g = (n: number) => `$${(tx * n).toFixed(2)}`;
  return [
    step(`Put $2,500 through the core product of ${name} on ${chain}, which reports TVL ${tvl}; the transaction costs ${g(1)} and takes 8 minutes.`, tx, 8),
    step(`Record what the ${name} page shows before and after your action — balances, counters, any score — so changes are verifiable: $0.00, 5 minutes.`, 0, 5),
    step(`Each week, watch the ${name} TVL trend and plan an exit if it falls three weeks running; the check costs $0.00 and 4 minutes.`, 0, 4),
    step(`Claim whatever ${name} lets you claim and compound it back if the product allows; that costs ${g(1)} and 6 minutes.`, tx, 6),
    step(`Exit ${name} on ${chain}: withdraw your funds in a single transaction costing ${g(1)}, about 8 minutes.`, tx, 8),
    step(`Set a reminder to re-read the ${name} documentation monthly for new reward or claim mechanics; $0.00, 3 minutes.`, 0, 3),
  ];
}

export function farmPlan(p: Protocol, odds: number, launchUsd: number, hasToken: boolean): FarmPlan {
  const { tier, perTxUsd } = gasTier(p.chains);
  const chain = p.chains[0] ?? 'its listed chain';
  const tvl = `$${(p.tvl_usd / 1e6).toFixed(1)}M`;
  const pos = 2500;
  const fam = family(p.category);
  const build = ({ lend: lendSteps, dex: dexSteps, vault: vaultSteps, rwa: rwaSteps, stake: stakeSteps, perp: perpSteps, generic: genericSteps } as Record<string, (n: string, c: string, t: string, tx: number) => FarmStep[]>)[fam];
  const steps = build(p.name, chain, tvl, perTxUsd);
  const entryGasUsd = steps[0].costUsd;
  const exitGasUsd = steps.find((s) => s.text.startsWith('Exit'))!.costUsd;
  const minutes = steps.reduce((s, x) => s + x.minutes, 0);
  const expectedDropUsd = pos * 0.10 * odds * Math.min(0.95, Math.max(0.25, 2e8 / (p.tvl_usd + 2e8)));
  const slippageUsd = pos * 0.004;
  const carryUsd = hasToken ? 0 : pos * 0.06 * (90 / 365);
  const netUsd = expectedDropUsd - (entryGasUsd + exitGasUsd + slippageUsd);
  const netAfterCarryUsd = netUsd - carryUsd;
  const netPerHourUsd = netAfterCarryUsd / (minutes / 60);
  const verdict = netUsd >= 110 && netPerHourUsd >= 65 ? 'FARM' : netUsd <= 40 ? 'SKIP' : 'THIN';
  return { steps, costUsd: steps.reduce((s, x) => s + x.costUsd, 0), minutes, positionUsd: pos, entryGasUsd, exitGasUsd, expectedDropUsd, slippageUsd, carryUsd, netUsd, netAfterCarryUsd, netPerHourUsd, verdict, perTxUsd, gasTier: tier };
}
