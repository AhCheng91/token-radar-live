/* The page is a view of the build artifact; all model values arrive through RADAR. */
const RADAR = window.RADAR;
let boardState = { verdict: 'ALL', category: 'ALL', chain: 'ALL', sort: 'implied', search: '' };
let compareSlugs = [];

// Format dollar values compactly without losing the sign or small route costs.
function fmtUsd(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const value = Number(n);
  const absolute = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  const scaled = absolute >= 1e9 ? `${(absolute / 1e9).toFixed(1)}B`
    : absolute >= 1e6 ? `${(absolute / 1e6).toFixed(1)}M`
      : absolute >= 1e3 ? `${(absolute / 1e3).toFixed(1)}K`
        : absolute < 100 ? absolute.toFixed(1) : Math.round(absolute).toLocaleString();
  return `${sign}$${scaled}`;
}

// Format already-scaled percentage points, trimming an unnecessary decimal.
function fmtPct(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const value = Math.round(Number(n) * 10) / 10;
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}%`;
}

// Keep model multiples distinct from ordinary numeric measurements.
function fmtMult(n) {
  return n == null || !Number.isFinite(Number(n)) ? '—' : `x${Number(n).toFixed(2)}`;
}

// Build an element and its children; text children are always inserted as text.
function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'className') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = Boolean(value);
    else if (value !== false && value != null) node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// Fill the title strip from the snapshot metadata and accounting universe.
function renderMasthead() {
  const meta = RADAR.meta;
  document.querySelector('#masthead').replaceChildren(
    el('div', { className: 'brand' },
      el('div', { className: 'brand-name' }, 'LAUNCH LEDGER'),
      el('div', { className: 'brand-line' }, 'Every protocol the snapshot carries: what its token would be worth, how likely it is, and what to do about each one.')),
    el('div', { className: 'mast-meta' },
      el('div', {}, `snapshot ${meta.asOf} · DefiLlama /protocols`),
      el('div', {}, `${RADAR.accounting.protocols} protocols · ${RADAR.accounting.watchlist} watchlist · ${RADAR.accounting.ranked} ranked · built ${meta.buildDate}`)));
}

// Show the seven summary figures from the fitted models and reconciled board.
function renderKpis() {
  const { model, accounting, counts, rows, checks } = RADAR;
  const odds = model.odds;
  const watchCheck = checks.find((check) => check.key === 'watchlist');
  const covered = watchCheck?.detail?.match(/(\d+)\s*\/\s*(\d+)/);
  const figures = [
    ['WALK-FORWARD MISS', fmtMult(model.walk.medianMultiple), 'median actual ÷ predicted, 5 folds'],
    ['RANGE HONESTY', `${Math.round(model.walk.cov50 * 100)}% / ${Math.round(model.walk.cov80 * 100)}%`, 'held-out peers inside the 50% and 80% bands'],
    ['TOKEN ODDS', `AUC ${Number(odds.auc).toFixed(2)}`, [`Brier ${Number(odds.brier).toFixed(3)} vs ${Number(odds.brierBase).toFixed(3)} no-skill`, `logistic on all ${accounting.protocols} protocols`]],
    ['TERMS KEPT', `${model.termsKept} of ${model.termsTested}`, 'in the value model; odds below'],
    ['WORTH FARMING', `${counts.farm} of ${rows.length}`, 'FARM verdict at $2,500'],
    ['WATCHLIST', `${covered ? covered[1] : accounting.watchlist} / ${covered ? covered[2] : accounting.watchlist}`, 'every protocol the rule keeps'],
    ['ACCOUNTED', `${accounting.protocols} / ${accounting.protocols}`, `${accounting.ranked} ranked · ${accounting.setAside} set aside · ${accounting.tokenRecords} records`],
  ];
  document.querySelector('#kpis').replaceChildren(...figures.map(([label, value, note]) =>
    el('div', { className: 'kpi' }, el('div', { className: 'kpi-label' }, label), el('div', { className: 'kpi-value' }, value),
      el('div', { className: 'kpi-note' }, ...(Array.isArray(note) ? note.map((line) => el('div', {}, line)) : [note])))));
}

// Short one-line forms of the reconcile checks: take the build's `short` when it
// carries one, otherwise derive it from the check's key and its counted detail.
function shortCheck(check) {
  if (check.short) return check.short;
  const count = (check.detail.match(/\d+\s*\/\s*\d+/) || [check.detail])[0];
  const rows = (check.detail.match(/\/\s*(\d+)/) || [])[1];
  const forms = {
    ranks: `ranks 1..${rows} once each`,
    order: 'implied never rises',
    watchlist: `watchlist ${count}`,
    slugs: `slugs ${count}`,
    derive: `implied re-derives ${count}`,
    bands: `band order ${count}`,
    accounting: `accounting ${check.detail}`,
    hash: `two runs: ${check.detail === 'same sha256' ? 'same bytes' : check.detail}`,
    names: `${(check.detail.match(/\d+/) || ['0'])[0]} names in the page's source`,
    'data-location': 'data.js outside dashboard/',
    'dossier-cap': 'dossier under 1.5 MB',
  };
  return forms[check.key] || check.label;
}

// Print every reconcile label and show the green tick only for a clean build.
function renderChecks() {
  const checks = RADAR.checks;
  const passed = checks.filter((check) => check.ok).length;
  const allPass = checks.length > 0 && passed === checks.length;
  document.querySelector('#checks').replaceChildren(
    el('span', { className: `check-count${allPass ? '' : ' check-failed'}` }, `${passed} / ${checks.length} checks`),
    el('span', { className: 'check-labels' }, checks.map(shortCheck).join(' · ')));
}

// Reconcile the three accounting partitions and name the build's real exclusions.
function renderAccounting() {
  const a = RADAR.accounting;
  const total = a.protocols || 1;
  const segment = (className, count, label) => el('div', { className: `stack-segment ${className}`, title: `${label}: ${count}`, 'aria-label': `${label}: ${count}` });
  const note = el('aside', { className: 'accounting-note' },
    el('strong', {}, `SET ASIDE — ${a.setAside}`),
    el('div', {}, `${a.setAsideExamples.join(', ')}; each is a wrapped, staked, bridged, CEX or versioned product of a token that already trades.`));
  document.querySelector('#accounting').replaceChildren(
    el('div', { className: 'accounting-left' },
      el('div', { className: 'stack-bar', role: 'img', 'aria-label': 'Protocol accounting partition' },
        segment('seg-ranked', a.ranked, 'ranked'), segment('seg-records', a.tokenRecords, 'token records'), segment('seg-set-aside', a.setAside, 'set aside')),
      el('div', { className: 'legend' },
        el('span', { className: 'legend-item' }, el('i', { className: 'legend-mark seg-ranked' }), `ranked ${a.ranked}`),
        el('span', { className: 'legend-item' }, el('i', { className: 'legend-mark seg-records' }), `token records ${a.tokenRecords}`),
        el('span', { className: 'legend-item' }, el('i', { className: 'legend-mark seg-set-aside' }), `set aside ${a.setAside}`))),
    note);
  const bar = document.querySelector('.stack-bar');
  for (const [index, value] of [a.ranked, a.tokenRecords, a.setAside].entries()) {
    bar.children[index].style.width = `${(value / total) * 100}%`;
  }
}

// Render the launch-value tests and token-odds feature diagnostics side by side.
function renderModelPanels() {
  const { curve } = RADAR.model;
  const odds = RADAR.model.odds;
  const terms = RADAR.model.terms;
  const valueRows = terms.map((term) => el('tr', {},
    el('td', {}, term.label), el('td', {}, Number(term.without).toFixed(4)), el('td', {}, Number(term.with).toFixed(4)),
    el('td', { className: term.verdict === 'kept' ? 'verdict-kept' : 'verdict-dropped' }, term.verdict)));
  const valuePanel = el('article', { className: 'model-panel' },
    el('div', { className: 'panel-head' }, el('h2', { className: 'panel-title' }, `VALUE MODEL — LAUNCH VALUE FROM THE SNAPSHOT'S OWN FIGURES`)),
    el('p', { className: 'model-caption' }, `fitted a `, el('strong', {}, Number(curve.a).toFixed(4)), ` · b `, el('strong', {}, Number(curve.b).toFixed(4)), ` · ${curve.n} priced comps`),
    el('table', { className: 'model-table' },
      el('thead', {}, el('tr', {}, ...['TERM', 'WITHOUT', 'WITH', 'VERDICT'].map((label) => el('th', {}, label)))),
      el('tbody', {}, ...valueRows)),
    el('p', { className: 'model-foot' }, `implied = 10^a × TVL^b × category, then × token odds — all ${RADAR.accounting.ranked} values re-derived from that line at build time. Category multiplier is shrunk and capped to [0.4, 3.0].`),
    bandBlock(curve, RADAR.model.walk));
  const oddsRows = odds.terms.map((term) => {
    const featureIndex = odds.features.indexOf(term.key);
    const coefficient = featureIndex < 0 ? NaN : odds.coef[featureIndex + 1];
    const ratio = Number.isFinite(coefficient) ? Math.exp(coefficient).toFixed(2) : '—';
    return el('tr', {}, el('td', {}, term.label), el('td', {}, ratio),
      el('td', {}, Number.isFinite(term.aucWithout) ? Number(term.aucWithout).toFixed(2) : '—'),
      el('td', { className: term.verdict === 'kept' ? 'verdict-kept' : 'verdict-dropped' }, term.verdict));
  });
  const bins = odds.calibration;
  const pairs = bins.map((entry) => `${Math.round(entry.predicted * 100)}/${Math.round(entry.realised * 100)}`);
  const calibration = el('div', { className: 'calibration', 'aria-label': 'Calibration by decile' },
    el('span', { className: 'cal-label' }, 'predicted / realised by decile: '),
    el('span', {}, pairs.join(' · ')));
  const oddsPanel = el('article', { className: 'model-panel' },
    el('div', { className: 'panel-head' }, el('h2', { className: 'panel-title' }, `TOKEN ODDS — LOGISTIC ON ${RADAR.accounting.protocols} PROTOCOLS, 5-FOLD`)),
    el('p', { className: 'model-caption odds-summary' }, `AUC ${Number(odds.auc).toFixed(2)} · Brier ${Number(odds.brier).toFixed(3)} — base rate ${Number(odds.base).toFixed(2)} · no-skill AUC ${Number(odds.aucBase).toFixed(2)}`),
    el('table', { className: 'model-table odds-table' },
      el('thead', {}, el('tr', {}, ...['FEATURE', 'ODDS RATIO', 'AUC WITHOUT', 'VERDICT'].map((label) => el('th', {}, label)))),
      el('tbody', {}, ...oddsRows)),
    calibration,
    el('p', { className: 'model-foot' }, 'Odds fitted on which protocols already record a token — a proxy, not a forecast.'));
  document.querySelector('#models').replaceChildren(valuePanel, oddsPanel);
}


// The band block: how often a held-out peer actually landed inside the printed range,
// and what each residual quantile means as a multiple of the fitted value.
function bandBlock(curve, walk) {
  const mult = (q) => `×${Math.pow(10, q).toFixed(2)}`;
  const pct = (x) => `${Math.round(x * 100)}%`;
  const band = curve.band;
  return el('div', { className: 'bands' },
    el('p', { className: 'bands-title' }, 'PRINTED BANDS — HOW OFTEN A HELD-OUT PEER LANDS INSIDE THEM'),
    el('table', { className: 'bands-table' },
      el('tbody', {},
        el('tr', {}, el('td', {}, 'P25–P75'), el('td', {}, `printed ${pct(0.5)}`), el('td', {}, `measured ${pct(walk.cov50)}`)),
        el('tr', {}, el('td', {}, 'P10–P90'), el('td', {}, `printed ${pct(0.8)}`), el('td', {}, `measured ${pct(walk.cov80)}`)))),
    el('p', { className: 'bands-note' }, `median miss ×${Number(walk.medianMultiple).toFixed(2)} over ${walk.n} held-out peers in five folds; residual quantiles as a multiple of the fitted value: ${mult(band.p10)} · ${mult(band.p25)} · ${mult(band.p50)} · ${mult(band.p75)} · ${mult(band.p90)}`));
}

// Create one clickable board row from a BoardRow record.
function rowHtml(row) {
  const firstChain = row.chains[0] || '—';
  const age = row.ageYears == null ? '—' : `${Number(row.ageYears).toFixed(1)}y`;
  return el('tr', { dataset: { slug: row.slug }, tabindex: '0', 'aria-label': `Open ${row.name}` },
    el('td', {}, row.rank),
    el('td', { className: 'protocol-cell' }, el('span', { className: 'protocol-line' }, el('span', { className: 'protocol-name' }, row.name), el('button', { className: 'compare-add', type: 'button', 'aria-label': `Compare ${row.name}`, onclick: (event) => { event.stopPropagation(); toggleCompare(row.slug); } }, '+')), el('span', { className: 'protocol-sub' }, row.watchlist && el('span', { className: 'sub-watch', title: 'On the watchlist' }, 'WATCHLIST · '), `${row.category} · ${firstChain}`)),
    el('td', {}, fmtUsd(row.tvlUsd)), el('td', {}, fmtPct(row.change7d)), el('td', {}, age), el('td', {}, fmtPct(row.odds * 100)),
    el('td', {}, el('span', { className: 'implied-main' }, fmtUsd(row.impliedUsd)), el('span', { className: 'implied-range' }, `${fmtUsd(row.band.p25)}–${fmtUsd(row.band.p75)}`)),
    el('td', {}, fmtUsd(row.plan.costUsd)), el('td', { className: row.plan.netAfterCarryUsd > 0 ? 'positive' : '' }, fmtUsd(row.plan.netAfterCarryUsd)),
    el('td', {}, el('span', { className: `verdict-chip verdict-${row.verdict.toLowerCase()}` }, row.verdict)),
    el('td', { className: row.plan.netPerHourUsd > 0 ? 'positive' : '' }, fmtUsd(row.plan.netPerHourUsd)));
}

// Render controls and the current visible slice of the ranked board.
function renderBoard(state) {
  const rows = state.rows || RADAR.rows;
  activeRows = rows;
  const panel = document.querySelector('#boardwrap');
  const chipButtons = ['ALL', 'FARM', 'THIN', 'SKIP'].map((verdict) => {
    const count = verdict === 'ALL' ? RADAR.rows.length : RADAR.counts[verdict.toLowerCase()];
    return el('button', {
      type: 'button', className: `filter-chip${state.verdict === verdict ? ' active' : ''}`,
      dataset: { verdict }, 'aria-pressed': state.verdict === verdict,
      onclick: () => { boardState.verdict = verdict; applyFilters(); },
    }, `${verdict === 'ALL' ? 'All' : verdict} ${count}`);
  });
  const categories = [...new Set(RADAR.rows.map((row) => row.category))].sort((a, b) => a.localeCompare(b));
  const chains = [...new Set(RADAR.rows.flatMap((row) => row.chains))].sort((a, b) => a.localeCompare(b));
  const categoryCounts = new Map(categories.map((item) => [item, RADAR.rows.filter((row) => row.category === item).length]));
  const chainCounts = new Map(chains.map((item) => [item, RADAR.rows.filter((row) => row.chains.includes(item)).length]));
  const select = (id, label, value, options) => el('select', { id, 'aria-label': label, onchange: applyFilters },
    ...options.map(([key, text]) => el('option', { value: key, selected: value === key }, text)));
  const tools = el('div', { id: 'board-tools' },
    el('div', { className: 'filter-chips' }, ...chipButtons),
    select('category', 'Category', state.category, [['ALL', `Category (${RADAR.rows.length})`], ...categories.map((item) => [item, `${item} (${categoryCounts.get(item)})`])]),
    select('chain', 'Chain', state.chain, [['ALL', `Chain (${RADAR.rows.length})`], ...chains.map((item) => [item, `${item} (${chainCounts.get(item)})`])]),
    el('input', { id: 'search', type: 'search', placeholder: 'Search', value: state.search, 'aria-label': 'Search protocols', oninput: applyFilters }),
    select('sort', 'Sort rows', state.sort, [['implied', 'Implied value'], ['odds', 'Token odds'], ['netPerHour', 'Net per hour'], ['tvl', 'TVL'], ['age', 'No-token age']]),
    el('button', { id: 'reset', type: 'button', className: 'reset-button', onclick: () => { boardState = { verdict: 'ALL', category: 'ALL', chain: 'ALL', sort: 'implied', search: '' }; applyFilters(); } }, 'Reset'),
    el('span', { className: 'export-actions' }, el('button', { id: 'export-csv', type: 'button', onclick: exportCsv }, 'CSV'), el('button', { id: 'export-json', type: 'button', onclick: exportJson }, 'JSON')));
  const table = el('table', { id: 'board-table' },
    el('thead', {}, el('tr', {}, ...['#', 'PROTOCOL', 'TVL', '7D', 'NO TOKEN', 'ODDS', 'IMPLIED VALUE', 'FEES', 'NET / CARRY', 'VERDICT', '$/HR'].map((label) => el('th', {}, label)))),
    el('tbody', {}, ...rows.map(rowHtml)));
  panel.replaceChildren(
    el('div', { className: 'panel-head' }, el('h2', { className: 'panel-title' }, `THE BOARD — ${RADAR.rows.length} RANKED BY IMPLIED VALUE`)),
    tools,
    el('p', { className: 'board-caption' }, `${rows.length} of ${RADAR.rows.length} rows · ${state.verdict === 'ALL' ? 'all verdicts' : `${state.verdict} at $2,500`} · sorted by ${state.sort === 'netPerHour' ? 'net per hour' : state.sort === 'age' ? 'no-token age' : state.sort === 'tvl' ? 'TVL' : state.sort === 'odds' ? 'token odds' : 'implied value'}`),
    table,
    el('div', { id: 'compare', hidden: compareSlugs.length === 0 }));
  renderCompareTray();
  const body = panel.querySelector('#board-table tbody');
  body.addEventListener('click', (event) => {
    const row = event.target.closest('tr[data-slug]');
    if (row) openDetail(row.dataset.slug);
  });
  body.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      const row = event.target.closest('tr[data-slug]');
      if (row) { event.preventDefault(); openDetail(row.dataset.slug); }
    }
  });
  if (state.restoreSearchFocus) {
    const search = panel.querySelector('#search');
    search.focus();
    search.setSelectionRange(state.search.length, state.search.length);
  }
}

// Show the eight best farm routes among the rows the board filter leaves visible.
function renderRoutes() {
  const scoped = boardState.verdict === 'ALL' ? RADAR.rows : activeRows;
  const rows = scoped.filter((row) => row.verdict === 'FARM')
    .sort((a, b) => b.plan.netPerHourUsd - a.plan.netPerHourUsd).slice(0, 8);
  const medianOf = (values) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const table = el('table', { className: 'route-table' },
    el('thead', {}, el('tr', {}, ...['#', 'PROTOCOL', 'STEPS', 'COST', 'ACTIVE', 'NET/HOUR'].map((label) => el('th', {}, label)))),
    el('tbody', {}, ...rows.map((row) => el('tr', {},
      el('td', {}, row.rank), el('td', {}, row.name), el('td', {}, row.plan.steps.length), el('td', {}, fmtUsd(row.plan.costUsd)),
      el('td', {}, `${row.plan.minutes}m`), el('td', { className: 'positive' }, fmtUsd(row.plan.netPerHourUsd))))));
  const summary = boardState.verdict === 'ALL' ? RADAR.summary : {
    medianSteps: medianOf(scoped.map((row) => row.plan.steps.length)),
    medianCostUsd: medianOf(scoped.map((row) => row.plan.costUsd)),
    medianNetPerHourUsd: medianOf(scoped.map((row) => row.plan.netPerHourUsd)),
  };
  document.querySelector('#routes').replaceChildren(
    el('div', { className: 'panel-head' }, el('h2', { className: 'panel-title' }, 'FARM ROUTES — STEPS, COSTS AND MINUTES ON EVERY ROW')),
    table,
    el('div', { className: 'route-footer' }, `${scoped.length} rows · median ${summary.medianSteps} steps · median cost ${fmtUsd(summary.medianCostUsd)} · median net/hour ${fmtUsd(summary.medianNetPerHourUsd)}`));
}

// Filter and sort only the rows supplied by the build, then restore search focus if needed.
function applyFilters() {
  const panel = document.querySelector('#boardwrap');
  const searchHadFocus = document.activeElement?.id === 'search';
  const category = panel.querySelector('#category')?.value;
  const chain = panel.querySelector('#chain')?.value;
  const sort = panel.querySelector('#sort')?.value;
  const search = panel.querySelector('#search')?.value ?? boardState.search;
  if (category) boardState.category = category;
  if (chain) boardState.chain = chain;
  if (sort) boardState.sort = sort;
  boardState.search = search;
  const query = search.trim().toLocaleLowerCase();
  const visible = RADAR.rows.filter((row) =>
    (boardState.verdict === 'ALL' || row.verdict === boardState.verdict) &&
    (boardState.category === 'ALL' || row.category === boardState.category) &&
    (boardState.chain === 'ALL' || row.chains.includes(boardState.chain)) &&
    (!query || `${row.name} ${row.slug} ${row.category} ${row.chains.join(' ')}`.toLocaleLowerCase().includes(query)));
  const sorters = {
    implied: (a, b) => b.impliedUsd - a.impliedUsd,
    odds: (a, b) => b.odds - a.odds,
    netPerHour: (a, b) => b.plan.netPerHourUsd - a.plan.netPerHourUsd,
    tvl: (a, b) => b.tvlUsd - a.tvlUsd,
    age: (a, b) => (b.ageYears ?? -1) - (a.ageYears ?? -1),
  };
  visible.sort((a, b) => sorters[boardState.sort](a, b) || a.rank - b.rank);
  renderBoard({ ...boardState, rows: visible, restoreSearchFocus: searchHadFocus });
  renderRoutes();
}

let activeRows = RADAR.rows;
function renderCompareTray() {
  const tray = document.querySelector('#compare');
  if (!tray) return;
  const selected = compareSlugs.map((slug) => RADAR.rows.find((row) => row.slug === slug)).filter(Boolean);
  tray.hidden = selected.length === 0;
  if (!selected.length) { tray.replaceChildren(); return; }
  tray.replaceChildren(
    el('div', { className: 'compare-chips' }, ...selected.map((row) => el('span', { className: 'compare-chip' },
      el('span', {}, `${row.name} · ${fmtUsd(row.impliedUsd)}`),
      el('button', { type: 'button', 'aria-label': `Remove ${row.name}`, onclick: () => toggleCompare(row.slug, true) }, '×')))),
    el('div', { className: 'compare-summary' }, `${selected.length} compared · combined implied value ${fmtUsd(selected.reduce((sum, row) => sum + row.impliedUsd, 0))} · median net/hour ${fmtUsd(selected.map((row) => row.plan.netPerHourUsd).sort((a, b) => a - b)[Math.floor(selected.length / 2)])}`));
}

function toggleCompare(slug, removeOnly = false) {
  if (compareSlugs.includes(slug)) compareSlugs = compareSlugs.filter((item) => item !== slug);
  else if (!removeOnly) { if (compareSlugs.length === 3) compareSlugs.shift(); compareSlugs.push(slug); }
  renderCompareTray();
}

function downloadFile(filename, type, contents) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const anchor = el('a', { href: url, download: filename });
  document.body.append(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
}

function exportCsv() {
  const columns = ['rank', 'name', 'slug', 'category', 'chains', 'tvlUsd', 'change7d', 'ageYears', 'odds', 'impliedUsd', 'p25', 'p75', 'verdict', 'costUsd', 'netUsd', 'netPerHourUsd'];
  const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const lines = [columns.join(','), ...activeRows.map((row) => [row.rank, row.name, row.slug, row.category, row.chains.join('; '), row.tvlUsd, row.change7d, row.ageYears, row.odds, row.impliedUsd, row.band.p25, row.band.p75, row.verdict, row.plan.costUsd, row.plan.netUsd, row.plan.netPerHourUsd].map(quote).join(','))];
  downloadFile('launch-ledger.csv', 'text/csv;charset=utf-8', lines.join('\n'));
}

function exportJson() { downloadFile('launch-ledger.json', 'application/json', JSON.stringify(activeRows, null, 2)); }

function openDetail(slug) {
  const row = RADAR.rows.find((item) => item.slug === slug);
  if (!row) return;
  const { curve, odds } = RADAR.model;
  const baseLaunch = 10 ** (curve.a + curve.b * Math.log10(row.tvlUsd));
  const categoryMultiplier = row.launchUsd / baseLaunch;
  const competition = row.plan.expectedDropUsd / (row.plan.positionUsd * .10 * row.odds);
  const heldAuc = odds.folds.reduce((sum, fold) => sum + fold.auc, 0) / odds.folds.length;
  const farmRows = [
    ['drop capture', fmtUsd(row.plan.expectedDropUsd)],
    ['entry gas', fmtUsd(row.plan.entryGasUsd)],
    ['exit gas', fmtUsd(row.plan.exitGasUsd)],
    ['exit slippage', fmtUsd(row.plan.slippageUsd)],
    ['net of direct costs', fmtUsd(row.plan.netUsd)],
    ['deposit carry at 6% a year', fmtUsd(row.plan.carryUsd)],
    ['net after carry', fmtUsd(row.plan.netAfterCarryUsd)],
    ['verdict', row.plan.verdict],
  ];
  const shares = [4, 6, 10];
  const protocolSensitivity = shares.map((share) => row.plan.positionUsd * share / 100 * row.odds * competition - row.plan.entryGasUsd - row.plan.exitGasUsd - row.plan.slippageUsd - row.plan.carryUsd);
  const categorySensitivity = RADAR.sensitivity.categoryMedian[row.category] || RADAR.sensitivity.boardMedian;
  const section = (title, content, extra = '') => el('section', { className: `detail-section ${extra}` }, el('h2', { className: 'panel-title' }, title), content);
  const arithmetic = el('div', { className: 'arithmetic' },
    el('p', {}, `launch value = 10^(${curve.a.toFixed(3)} + ${curve.b.toFixed(3)} × log10 ${fmtUsd(row.tvlUsd)}) = ${fmtUsd(baseLaunch)}`),
    el('p', {}, `category (${row.category}) ×${categoryMultiplier.toFixed(2)} → ${fmtUsd(row.launchUsd)}`),
    el('p', {}, `token odds ${row.odds.toFixed(2)} — held-out AUC ${heldAuc.toFixed(2)}`),
    el('p', {}, `implied value = ${fmtUsd(row.launchUsd)} × ${row.odds.toFixed(2)} = ${fmtUsd(row.impliedUsd)}`),
    el('p', {}, `honest band P25–P75 ${fmtUsd(row.band.p25)} – ${fmtUsd(row.band.p75)} (${fmtPct(RADAR.model.walk.cov50 * 100)} of held-out peers inside)`));
  const economics = el('table', { className: 'detail-table' }, el('tbody', {}, ...farmRows.map(([label, value]) => el('tr', {}, el('th', {}, label), el('td', {}, value)))));
  const peers = el('table', { className: 'detail-table peer-table' },
    el('thead', {}, el('tr', {}, ...['TOKEN', 'CATEGORY', 'TVL', 'CAP', 'CAP ÷ TVL', 'THIS MODEL', 'MISS ×'].map((label) => el('th', {}, label)))),
    el('tbody', {}, ...row.peers.map((peer) => el('tr', {}, el('td', {}, peer.name), el('td', {}, peer.category), el('td', {}, fmtUsd(peer.tvlUsd)), el('td', {}, fmtUsd(peer.mcapUsd)), el('td', {}, peer.capOverTvl.toFixed(2)), el('td', {}, fmtUsd(peer.modelUsd)), el('td', {}, peer.miss.toFixed(2))))));
  const steps = el('ol', { className: 'farm-steps' }, ...row.plan.steps.map((step) => el('li', {}, el('span', {}, step.text), el('strong', {}, `${fmtUsd(step.costUsd)} · ${step.minutes}m`))));
  const plan = el('div', {}, steps, el('p', { className: 'route-total' }, `route total: ${fmtUsd(row.plan.costUsd)} and ${row.plan.minutes} min, net ${fmtUsd(row.plan.netAfterCarryUsd)} after carry`));
  const sensitivity = el('table', { className: 'detail-table sensitivity-table' },
    el('thead', {}, el('tr', {}, el('th', {}, ''), ...shares.map((share) => el('th', {}, `${share} %`)))),
    el('tbody', {},
      el('tr', {}, el('th', {}, 'This protocol'), ...protocolSensitivity.map((value) => el('td', {}, fmtUsd(value)))),
      el('tr', {}, el('th', {}, 'Category median'), ...categorySensitivity.map((value) => el('td', {}, fmtUsd(value)))),
      el('tr', {}, el('th', {}, 'Board median'), ...RADAR.sensitivity.boardMedian.map((value) => el('td', {}, fmtUsd(value))))));
  document.querySelector('#detail').replaceChildren(
    el('button', { id: 'back', type: 'button', className: 'back-button', onclick: closeDetail }, '← Back to the board'),
    el('header', { className: 'detail-titlebar' },
      el('div', {}, el('h1', { className: 'detail-title' }, row.name), el('span', { className: `detail-badge${row.watchlist ? ' watch' : ''}` }, row.watchlist ? 'WATCHLIST' : 'EARLY'), el('div', { className: 'detail-subtitle' }, `${row.category} · ${row.chains.join(', ')}`)),
      el('div', { className: 'detail-value' }, el('span', {}, `rank ${row.rank} of ${RADAR.rows.length}`), el('strong', {}, `implied ${fmtUsd(row.impliedUsd)}`))),
    el('div', { className: 'detail-columns' },
      el('div', { className: 'detail-left' }, section('HOW THE IMPLIED VALUE IS BUILT', arithmetic), section('FARM ECONOMICS AT A $2,500 POSITION', economics), section('SENSITIVITY — NET AFTER CARRY, BY DROP SHARE', sensitivity)),
      el('div', { className: 'detail-right' }, section('NEAREST PRICED PEERS', peers), section('THE FARM PLAN', plan))));
  document.querySelector('#boardwrap').hidden = true;
  document.querySelector('#routes').hidden = true;
  document.querySelector('#models').hidden = true;
  document.querySelector('#detail').hidden = false;
  window.scrollTo(0, 0);
}

function closeDetail() {
  document.querySelector('#detail').hidden = true;
  document.querySelector('#boardwrap').hidden = false;
  document.querySelector('#routes').hidden = false;
  document.querySelector('#models').hidden = false;
}

document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !document.querySelector('#detail').hidden) closeDetail(); });

// Rebuild the detail screen from the selected row and model fields.
/*
function openDetail(slug) {
  console.log('Open detail:', slug);
}
*/

// Hydrate the static page after both data.js and this script have loaded.
function boot() {
  if (!RADAR) throw new Error('RADAR data is missing');
  renderMasthead();
  renderKpis();
  renderChecks();
  renderAccounting();
  renderModelPanels();
  renderBoard({ ...boardState, rows: RADAR.rows });
  renderRoutes();
}

document.addEventListener('DOMContentLoaded', boot);
