import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Snapshot, Partition, Protocol } from './snapshot.ts';
import { fitLaunchCurve, categoryMultipliers, termSurvival, walkForward, launchValue, type TermTest } from './value.ts';
import { fitTokenOdds, tokenOdds, type OddsModel } from './odds.ts';
import { farmPlan, type FarmPlan } from './farm.ts';
import { median } from './stats.ts';

export type Peer = { name: string; category: string; tvlUsd: number; mcapUsd: number; capOverTvl: number; modelUsd: number; miss: number };
export type BoardRow = { rank: number; slug: string; name: string; category: string; chains: string[]; watchlist: boolean; tvlUsd: number; change7d: number | null; ageYears: number | null; odds: number; launchUsd: number; impliedUsd: number; band: { p10: number; p25: number; p75: number; p90: number }; verdict: 'FARM' | 'THIN' | 'SKIP'; plan: FarmPlan; peers: Peer[] };
export type Check = { key: string; label: string; ok: boolean; detail: string; short?: string };
export type RadarData = { meta: { version: string; asOf: string; protocols: number; ranked: number; buildLabel: string; buildDate: string }; model: { curve: { a: number; b: number; n: number; band: { p10: number; p25: number; p50: number; p75: number; p90: number } }; terms: TermTest[]; walk: { n: number; medianMultiple: number; cov50: number; cov80: number }; odds: OddsModel; termsKept: number; termsTested: number }; accounting: { protocols: number; priced: number; noCapToken: number; setAside: number; ranked: number; watchlist: number; belowFloor: number; tokenRecords: number; setAsideExamples: string[] }; counts: { farm: number; thin: number; skip: number }; summary: { medianSteps: number; medianCostUsd: number; medianNetPerHourUsd: number }; sensitivity: { boardMedian: number[]; categoryMedian: Record<string, number[]> }; checks: Check[]; rows: BoardRow[] };

const YEAR = 2026 + 10 / 12 + 13 / 365.25;
const age = (p: Protocol) => p.listed_at ? Math.max(0, YEAR - Number(p.listed_at.slice(0,4)) - (Number(p.listed_at.slice(5,7))-1)/12 - (Number(p.listed_at.slice(8,10))-1)/365.25) : null;
const logDistance = (a: number,b: number) => Math.abs(Math.log10(Math.max(a,1))-Math.log10(Math.max(b,1)));

export function buildBoard(snapshot: Snapshot, part: Partition): { rows: BoardRow[]; radar: RadarData } {
  const curve = fitLaunchCurve(part.priced), cats = categoryMultipliers(part.priced, curve), survival = termSurvival(part.priced, curve, 7), walk = walkForward(part.priced, 7), oddsModel = fitTokenOdds(snapshot.protocols, 7);
  const rows = part.ranked.map((p) => {
    const launchUsd = launchValue(p, curve, cats, survival.terms), odds = tokenOdds(oddsModel, p), impliedUsd = Math.round(launchUsd * odds);
    const band = { p10: impliedUsd * 10 ** curve.band.p10, p25: impliedUsd * 10 ** curve.band.p25, p75: impliedUsd * 10 ** curve.band.p75, p90: impliedUsd * 10 ** curve.band.p90 };
    const plan = farmPlan(p, odds, launchUsd, Boolean(p.gecko_id !== null || p.symbol !== null || (p.mcap_usd ?? 0) > 0));
    const peers = part.priced.map((q) => ({ p:q, same:q.category===p.category, distance:logDistance(q.tvl_usd,p.tvl_usd) })).sort((a,b)=>Number(b.same)-Number(a.same)||a.distance-b.distance).slice(0,5).map(({p:q})=>{ const modelUsd=launchValue(q,curve,cats,survival.terms); return {name:q.name,category:q.category??'',tvlUsd:q.tvl_usd,mcapUsd:q.mcap_usd??0,capOverTvl:(q.mcap_usd??0)/Math.max(q.tvl_usd,1),modelUsd,miss:(q.mcap_usd??0)/Math.max(modelUsd,1)}; });
    return { rank:0, slug:p.slug,name:p.name,category:p.category??'',chains:p.chains,watchlist:part.watchlist.some(w=>w.slug===p.slug),tvlUsd:p.tvl_usd,change7d:p.change_7d,ageYears:age(p),odds,launchUsd,impliedUsd,band,verdict:plan.verdict,plan,peers };
  }).sort((a,b)=>b.impliedUsd-a.impliedUsd||a.slug.localeCompare(b.slug));
  rows.forEach((r,i)=>r.rank=i+1);
  const counts={farm:rows.filter(r=>r.verdict==='FARM').length,thin:rows.filter(r=>r.verdict==='THIN').length,skip:rows.filter(r=>r.verdict==='SKIP').length};
  const sensitivityValues=(rs:BoardRow[], share:number)=>rs.map(r=>2500*share*r.odds*Math.min(.95,Math.max(.15,2e8/(r.tvlUsd+2e8)))-r.plan.entryGasUsd-r.plan.exitGasUsd-r.plan.slippageUsd-r.plan.carryUsd);
  const shares=[.04,.06,.10]; const catsOut:Record<string,number[]>={};
  for(const c of [...new Set(rows.map(r=>r.category))]) catsOut[c]=shares.map(s=>median(sensitivityValues(rows.filter(r=>r.category===c),s)));
  const radar:RadarData={meta:{version:'5',asOf:snapshot.asOf,protocols:part.counts.protocols,ranked:rows.length,buildLabel:'Token Launch Radar v5',buildDate:'2026-12-14'},model:{curve:{a:curve.a,b:curve.b,n:curve.n,band:curve.band},terms:survival.terms,walk,odds:oddsModel,termsKept:survival.kept,termsTested:survival.tested},accounting:{...part.counts,setAsideExamples:part.setAside.slice(0,3).map(p=>p.name)},counts,summary:{medianSteps:median(rows.map(r=>r.plan.steps.length)),medianCostUsd:median(rows.map(r=>r.plan.costUsd)),medianNetPerHourUsd:median(rows.map(r=>r.plan.netPerHourUsd))},sensitivity:{boardMedian:shares.map(s=>median(sensitivityValues(rows,s))),categoryMedian:catsOut},checks:[],rows};
  return {rows,radar};
}

function walkFiles(root:string):string[]{let out:string[]=[]; for(const ent of readdirSync(root,{withFileTypes:true})){const p=join(root,ent.name); if(ent.isDirectory()) out=out.concat(walkFiles(p)); else if(ent.isFile())out.push(p);} return out;}
export function reconcile(rows: BoardRow[], part: Partition, snapshot: Snapshot, dashboardDir: string, dossierBytes: number, ownHash: string|null, priorHash: string|null): Check[] {
  const ranks=rows.map(r=>r.rank), sorted=rows.every((r,i)=>i===0||rows[i-1].impliedUsd>=r.impliedUsd), covered=snapshot.watchlist.every(slug=>rows.some(r=>r.slug===slug));
  const boardSet=new Set(rows.map(r=>r.slug)), expected=new Set(part.ranked.map(r=>r.slug)); const names=rows.map(r=>r.name).filter(n=>n.length>=4);
  const files=walkFiles(dashboardDir), hits=names.filter(n=>files.some(f=>readFileSync(f,'utf8').includes(n))).length;
  const curve=fitLaunchCurve(part.priced), cats=categoryMultipliers(part.priced,curve), survival=termSurvival(part.priced,curve,7);
  const protocols=new Map(snapshot.protocols.map(p=>[p.slug,p]));
  const derived=rows.filter(r=>{const p=protocols.get(r.slug); return p!==undefined&&Math.abs(r.impliedUsd-Math.round(launchValue(p,curve,cats,survival.terms)*r.odds))<=1;}).length;
  const checks:Check[]=[
    {key:'ranks',label:`ranks 1..${rows.length} once each`,ok:new Set(ranks).size===rows.length&&ranks.every((n)=>n>=1&&n<=rows.length),detail:`${new Set(ranks).size}/${rows.length}`,short:`ranks 1..${rows.length} once each`},
    {key:'order',label:'implied never rises as rank ascends',ok:sorted,detail:sorted?'non-increasing':'rise found',short:'implied never rises'},
    {key:'watchlist',label:`watchlist ${part.counts.watchlist}/${part.counts.watchlist} covered`,ok:covered,detail:`${part.watchlist.filter(p=>rows.some(r=>r.slug===p.slug)).length}/${part.counts.watchlist}`,short:`watchlist ${part.watchlist.filter(p=>rows.some(r=>r.slug===p.slug)).length}/${part.counts.watchlist}`},
    {key:'slugs',label:`every slug is the snapshot's ${expected.size}/${expected.size}`,ok:boardSet.size===expected.size&&[...expected].every(s=>boardSet.has(s)),detail:`${[...expected].filter(s=>boardSet.has(s)).length}/${expected.size}`,short:`slugs ${[...expected].filter(s=>boardSet.has(s)).length}/${expected.size}`},
    {key:'derive',label:`implied re-derives from the printed curve (${derived}/${rows.length} within $1)`,ok:derived===rows.length,detail:`${derived}/${rows.length}`,short:`implied re-derives ${derived}/${rows.length}`},
    {key:'bands',label:`band order p10 <= p25 <= implied <= p75 <= p90 (${rows.length}/${rows.length})`,ok:rows.every(r=>r.band.p10<=r.band.p25&&r.band.p25<=r.impliedUsd&&r.impliedUsd<=r.band.p75&&r.band.p75<=r.band.p90),detail:`${rows.filter(r=>r.band.p10<=r.band.p25&&r.band.p25<=r.impliedUsd&&r.impliedUsd<=r.band.p75&&r.band.p75<=r.band.p90).length}/${rows.length}`,short:`band order ${rows.filter(r=>r.band.p10<=r.band.p25&&r.band.p25<=r.impliedUsd&&r.impliedUsd<=r.band.p75&&r.band.p75<=r.band.p90).length}/${rows.length}`},
    {key:'accounting',label:`accounting closes ${part.counts.ranked} + ${part.counts.setAside} + ${part.counts.tokenRecords} = ${part.counts.protocols}`,ok:part.counts.ranked+part.counts.setAside+part.counts.tokenRecords===part.counts.protocols,detail:`${part.counts.ranked} + ${part.counts.setAside} + ${part.counts.tokenRecords} = ${part.counts.protocols}`,short:`accounting ${part.counts.ranked} + ${part.counts.setAside} + ${part.counts.tokenRecords} = ${part.counts.protocols}`},
    {key:'hash',label:'two runs wrote the same bytes',ok:priorHash===null||ownHash===priorHash,detail:'compared by the two-run pass',short:'two runs same bytes'},
     {key:'names',label:`no protocol name in the page's source (${hits} of ${rows.length})`,ok:hits===0,detail:`${hits} of ${rows.length}`,short:`${hits} names in the page's source`},
  ];
  return checks;
}
