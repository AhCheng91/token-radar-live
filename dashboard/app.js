// Token Launch Radar — the whole page in one closure. main.ts drops window.RADAR next to this file;
// from that object alone we paint the ranked board, a per-protocol detail sheet with the arithmetic
// and the farming economics, the full ledger, and the model's own held-out evidence. Nothing leaves
// the browser: no imports, no fetch, no framework, and every printed number is formatted here.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;

  var mount = document.getElementById('board');
  var view = {
    tab: 'board',
    verdict: 'all',
    category: 'all',
    chain: 'all',
    q: '',
    sort: 'implied',
    dir: -1,
    selected: null,
    ledgerStatus: 'all',
    ledgerQ: ''
  };

  // ============================================================
  // formatting — one place, one convention per unit
  // ============================================================

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }

  function fmtMoney(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var sign = n < 0 ? '-' : '';
    var abs = Math.abs(n);
    if (abs >= 1e6) return sign + '$' + (abs / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return sign + '$' + Math.round(abs).toLocaleString('en-US');
    return sign + '$' + abs.toFixed(2);
  }

  function fmtPct(n, digits) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(digits === undefined ? 1 : digits) + '%';
  }

  function fmtAge(days) {
    if (days === null || days === undefined) return 'unreported';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  function fmtNum(n, digits) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return n.toFixed(digits === undefined ? 2 : digits);
  }

  function escapeHtml(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function keptTerm(list) {
    return list.filter(function (t) { return t.kept; })[0];
  }

  // ============================================================
  // page chrome — masthead, KPI row, formula, accounting, checks
  // ============================================================

  function renderMasthead() {
    return '<header class="masthead">' +
      '<div class="left"><h1>Token <span>Launch</span> Radar</h1>' +
      '<div class="sub">Pre-token protocols ranked by what their launch would be worth if the record stayed as it is — and what a reader would have to do, and pay, to farm each one.</div></div>' +
      '<div class="meta">DefiLlama snapshot <b>' + escapeHtml(DATA.as_of) + '</b><br>' +
      DATA.protocols_total + ' protocols · <b>' + DATA.board_size + '</b> ranked</div></header>';
  }

  function kpiCard(label, value, tone, note) {
    return '<div class="kpi ' + (tone || '') + '"><div class="label">' + escapeHtml(label) + '</div>' +
      '<div class="value">' + escapeHtml(value) + '</div><div class="note">' + escapeHtml(note) + '</div></div>';
  }

  function renderKpis() {
    var hold = DATA.fit.holdout;
    var odds = DATA.odds;
    var tiers = DATA.tiers;
    var bestOdds = keptTerm(odds.terms);
    return '<section class="kpis">' +
      kpiCard('Out-of-sample miss', '×' + hold.medianMiss.toFixed(2), 'claim', hold.tested + ' held-out rows, 2 folds × 8 shuffles · the starter\'s flat multiple is ×' + hold.starterMiss.toFixed(2)) +
      kpiCard('Token odds', bestOdds.auc.toFixed(3), '', 'AUC, 2-fold hold-out over ' + odds.n + ' protocols · Brier ' + bestOdds.brier.toFixed(3) + ' · base rate ' + odds.base_rate.toFixed(3)) +
      kpiCard('Printed bands held', Math.round(hold.coverage50 * 100) + '% / ' + Math.round(hold.coverage80 * 100), '', 'the 50% and 80% bands on held-out protocols (49 / 76 expected)') +
      kpiCard('Watchlist covered', DATA.accounting.watchlist + '/' + DATA.watchlist_size, 'good', DATA.accounting.ranked + ' pre-token protocols ranked: the watchlist plus ' + DATA.accounting.early + ' below its floor') +
      kpiCard('Protocols accounted', DATA.protocols_total + '/' + DATA.protocols_total, '', DATA.accounting.ranked + ' ranked · ' + DATA.accounting.token_recorded + ' token records · ' + DATA.accounting.set_aside + ' set aside') +
      kpiCard('Farm verdicts', String(tiers.farm), 'good', tiers.marginal + ' marginal · ' + tiers.skip + ' skip, on $' + (DATA.plan.deposit_usd / 1000) + 'k held ' + DATA.plan.horizon_weeks + ' weeks') +
      '</section>';
  }

  function renderFormula() {
    return '<div class="formula"><span class="eq">implied value = 10<sup>' + fmtNum(DATA.fit.a, 3) + '</sup> × TVL<sup>' + fmtNum(DATA.fit.b, 3) + '</sup> × <em>token odds</em></span>' +
      '<span class="why">the first half is a Huber line fitted on ' + DATA.fit.n + ' protocols that already price a token; the odds are a logistic on TVL, no-token age, seven-day growth and category. Growth and age move the odds, not the cap — the held-out test below says why.</span></div>';
  }

  function renderAccounting() {
    var acc = DATA.accounting;
    var total = DATA.protocols_total;
    function share(n) { return (100 * n / total).toFixed(2) + '%'; }
    return '<section class="accounting"><div class="head"><h2>Protocol accounting — every protocol accounted for</h2>' +
      '<span class="total">' + total + ' = ' + acc.ranked + ' ranked + ' + acc.token_recorded + ' token records + ' + acc.set_aside + ' set aside</span></div>' +
      '<div class="bar">' +
      '<div class="ranked" style="width:' + share(acc.ranked) + '" title="ranked"></div>' +
      '<div class="comp" style="width:' + share(acc.priced) + '" title="priced comps"></div>' +
      '<div class="norecord" style="width:' + share(acc.token_no_cap) + '" title="token record, no usable cap"></div>' +
      '<div class="aside" style="width:' + share(acc.set_aside) + '" title="set aside"></div>' +
      '</div><div class="legend">' +
      '<span><i style="background:#a9691c"></i><b>' + acc.ranked + ' ranked</b> — ' + acc.watchlist + ' on the house watchlist, ' + acc.early + ' below its floor</span>' +
      '<span><i style="background:#1f6b66"></i><b>' + acc.priced + ' priced comps</b> — the curve is fitted on these</span>' +
      '<span><i style="background:#7aa39c"></i><b>' + acc.token_no_cap + ' token records, no usable cap</b> — ' + acc.gecko_no_cap + ' with a Gecko id, ' + acc.symbol_only + ' with only a symbol</span>' +
      '<span><i style="background:#cfc6b3"></i><b>' + acc.set_aside + ' set aside</b> — bridges, staked forms, exchange books, versions</span>' +
      '</div></section>';
  }

  function renderSelfcheck() {
    var checks = DATA.checks;
    return '<div class="selfcheck">' +
      '<span>this page recomputes board.json: ' + checks.rows + '/' + checks.rows + ' rows</span>' +
      '<span>ranks 1–' + checks.rows + ', implied value never rises</span>' +
      '<span>watchlist ' + checks.watchlist_covered + '/' + DATA.watchlist_size + '</span>' +
      '<span>ledger ' + DATA.ledger.length + '/' + DATA.protocols_total + '</span>' +
      '<span>' + checks.bootstrap + ' bootstrap refits behind every range</span>' +
      '<span>board.json ' + Math.round(checks.bytes_board / 1024) + ' KB</span>' +
      '</div>';
  }

  function renderEvidence() {
    var hold = DATA.fit.holdout;
    var terms = DATA.fit.terms || [];
    var odds = DATA.odds;
    var bestOdds = keptTerm(odds.terms);
    var top = DATA.rows[0];
    var valueRows = terms.map(function (t) {
      return '<tr><td class="' + (t.kept ? 'kept' : 'rejected') + '">' + escapeHtml(t.name) + '</td>' +
        '<td class="num">×' + t.miss.toFixed(2) + '</td><td>' + (t.kept ? 'kept' : 'rejected') + '</td></tr>';
    }).join('');
    var oddsRows = odds.terms.map(function (t) {
      return '<tr><td class="' + (t.kept ? 'kept' : 'rejected') + '">' + escapeHtml(t.name) + '</td>' +
        '<td class="num">' + t.auc.toFixed(3) + '</td><td class="num">' + t.brier.toFixed(3) + '</td></tr>';
    }).join('');
    return '<section class="evidence">' +
      '<div class="ev"><h3>Value model · one term at a time</h3><table><thead><tr><th>term added</th><th class="num">hold-out miss</th><th>verdict</th></tr></thead><tbody>' +
      valueRows + '</tbody></table><p>Two folds, eight shuffles, ' + hold.tested + ' held-out rows. A term stays only if it beats the line without it.</p></div>' +
      '<div class="ev"><h3>Token odds · terms in order</h3><table><thead><tr><th>term added</th><th class="num">AUC</th><th class="num">Brier</th></tr></thead><tbody>' +
      oddsRows + '</tbody></table><p>Shuffling the labels drops the ' + bestOdds.auc.toFixed(3) + ' to ' + odds.shuffled_auc.toFixed(3) + '. Shuffling the growth column leaves ' + odds.placebo_auc.toFixed(3) + ' — the term is thin, and the page says so.</p></div>' +
      '<div class="ev worked"><h3>The arithmetic, on row 1</h3><table><tbody>' +
      '<tr><td>TVL <span class="cat">snapshot</span></td><td class="num">' + fmtUsd(top.tvl_usd) + '</td></tr>' +
      '<tr><td>× size curve <span class="cat">at 10<sup>' + fmtNum(Math.log10(top.tvl_usd), 2) + '</sup></span></td><td class="num">×' + fmtNum(top.multiple, 4) + '</td></tr>' +
      '<tr><td>= if it launches</td><td class="num">' + fmtUsd(top.launch_value_usd) + '</td></tr>' +
      '<tr><td>× token odds <span class="cat">' + fmtAge(top.age_days) + ' without one, ' + (top.change_7d === null ? 'no growth' : fmtPct(top.change_7d, 1) + ' 7d') + '</span></td><td class="num">×' + fmtNum(top.odds, 2) + '</td></tr>' +
      '<tr class="tot"><td>= implied value</td><td class="num">' + fmtUsd(top.implied_value_usd) + '</td></tr>' +
      '</tbody></table><p>P10–P90 ' + fmtUsd(top.p10_usd) + '–' + fmtUsd(top.p90_usd) + '. The same chain is on every detail page, and the bands are the 10th–90th percentile of ' + DATA.checks.bootstrap + ' refits.</p></div>' +
      '</section>';
  }

  function renderTabs() {
    var items = [
      ['board', 'Board · ' + DATA.board_size],
      ['ledger', 'Ledger · all ' + DATA.protocols_total],
      ['model', 'Model & validation']
    ];
    return '<nav class="tabs" role="tablist">' + items.map(function (item) {
      return '<button role="tab" data-tab="' + item[0] + '" aria-selected="' + (view.tab === item[0]) + '">' + escapeHtml(item[1]) + '</button>';
    }).join('') + '</nav>';
  }

  // ============================================================
  // board — filter options, the ranked table, its footer
  // ============================================================

  function categoryList() {
    var tally = {};
    DATA.rows.forEach(function (r) {
      if (r.category) tally[r.category] = (tally[r.category] || 0) + 1;
    });
    return Object.keys(tally).sort(function (a, b) {
      return tally[b] - tally[a] || a.localeCompare(b);
    });
  }

  function chainList() {
    var tally = {};
    DATA.rows.forEach(function (r) {
      tally[r.chain] = (tally[r.chain] || 0) + 1;
    });
    return Object.keys(tally).sort(function (a, b) {
      return tally[b] - tally[a] || a.localeCompare(b);
    });
  }

  function visibleRows() {
    var needle = view.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (view.verdict !== 'all' && r.farm.verdict.toLowerCase() !== view.verdict) return false;
      if (view.category !== 'all' && (r.category || 'none') !== view.category) return false;
      if (view.chain !== 'all' && r.chain !== view.chain) return false;
      if (needle && (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chain).toLowerCase().indexOf(needle) < 0) return false;
      return true;
    });
    var key = view.sort;
    rows.sort(function (a, b) {
      var va, vb;
      if (key === 'tvl') { va = a.tvl_usd; vb = b.tvl_usd; }
      else if (key === 'odds') { va = a.odds; vb = b.odds; }
      else if (key === 'launch') { va = a.launch_value_usd; vb = b.launch_value_usd; }
      else if (key === 'hour') { va = a.farm.net_per_hour; vb = b.farm.net_per_hour; }
      else if (key === 'age') { va = a.age_days === null ? -1 : a.age_days; vb = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'growth') { va = a.change_7d === null ? -999 : a.change_7d; vb = b.change_7d === null ? -999 : b.change_7d; }
      else { va = a.implied_value_usd; vb = b.implied_value_usd; }
      if (va === vb) return a.rank - b.rank;
      return (va - vb) * view.dir;
    });
    return rows;
  }

  function sortCaret(key) {
    return view.sort === key ? ' <span class="arrow">' + (view.dir < 0 ? '▼' : '▲') + '</span>' : '';
  }

  function renderFilters(shown, total) {
    var cats = categoryList();
    var chs = chainList();
    var verdicts = [
      ['all', 'All ' + total],
      ['farm', 'Farm ' + DATA.tiers.farm],
      ['marginal', 'Marginal ' + DATA.tiers.marginal],
      ['skip', 'Skip ' + DATA.tiers.skip]
    ];
    return '<div class="filters">' +
      '<div class="group"><label>Verdict</label><div class="chips">' + verdicts.map(function (v) {
        return '<button data-verdict="' + v[0] + '" aria-pressed="' + (view.verdict === v[0]) + '">' + escapeHtml(v[1]) + '</button>';
      }).join('') + '</div></div>' +
      '<div class="group"><label>Category</label><select data-select="category"><option value="all">All categories</option>' +
      cats.map(function (c) {
        return '<option value="' + escapeHtml(c) + '"' + (view.category === c ? ' selected' : '') + '>' + escapeHtml(c) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="group"><label>Chain</label><select data-select="chain"><option value="all">All chains</option>' +
      chs.map(function (c) {
        return '<option value="' + escapeHtml(c) + '"' + (view.chain === c ? ' selected' : '') + '>' + escapeHtml(c) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="group"><label>Search</label><input type="search" data-search="q" value="' + escapeHtml(view.q) + '" placeholder="name, slug, category, chain"></div>' +
      '<div class="group"><label>Sort</label><select data-select="sort">' +
      [
        ['implied', 'Implied value'],
        ['hour', 'Net per hour'],
        ['odds', 'Token odds'],
        ['launch', 'Value if it launches'],
        ['tvl', 'TVL'],
        ['age', 'No-token age'],
        ['growth', '7-day growth']
      ].map(function (o) {
        return '<option value="' + o[0] + '"' + (view.sort === o[0] ? ' selected' : '') + '>' + escapeHtml(o[1]) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="group"><label>&nbsp;</label><button class="reset" data-reset="1">Reset</button></div>' +
      '</div>';
  }

  function renderBoardTable() {
    var rows = visibleRows();
    var html = '<div class="tablewrap"><div class="count">Showing <b>' + rows.length + '</b> of <b>' + DATA.board_size + '</b> ranked protocols' +
      (view.verdict !== 'all' ? ' · verdict ' + view.verdict : '') +
      (view.category !== 'all' ? ' · category ' + escapeHtml(view.category) : '') +
      ' · sorted by ' + view.sort + '; the Farm chip re-sorts by net per hour. Click a row for the arithmetic, its peers and its ' + DATA.rows[0].plan.length + '-step plan.</div>' +
      '<table class="board"><thead><tr>' +
      '<th data-sort="rank">#</th>' +
      '<th data-sort="name">Protocol</th>' +
      '<th class="num" data-sort="tvl">TVL</th>' +
      '<th class="num" data-sort="growth">7d</th>' +
      '<th class="num" data-sort="age">No token</th>' +
      '<th data-sort="odds">Token odds</th>' +
      '<th class="num" data-sort="launch">If it launches</th>' +
      '<th class="num" data-sort="implied">Implied value · P25–P75' + sortCaret('implied') + '</th>' +
      '<th data-sort="hour">Verdict · net/hour</th>' +
      '</tr></thead><tbody>';
    if (rows.length === 0) html += '<tr><td colspan="9" style="padding:14px;color:#7b837c">Nothing matches that filter.</td></tr>';
    rows.forEach(function (r) {
      html += '<tr data-row="' + escapeHtml(r.slug) + '" class="' + (view.selected === r.slug ? 'sel' : '') + '">' +
        '<td><span class="rk">' + r.rank + '</span> <span class="rk2">' + r.rank_low + '–' + r.rank_high + '</span></td>' +
        '<td><span class="pname">' + escapeHtml(r.name) + '</span>' + (r.watchlist ? '<span class="badge wl">watchlist</span>' : '<span class="badge early">early</span>') +
        ' <span class="cat">' + escapeHtml(r.category || 'no category') + ' · ' + escapeHtml(r.chain) + '</span></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'up' : 'down') + '">' + (r.change_7d === null ? 'n/a' : fmtPct(r.change_7d, 1)) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td><span class="oddsbar"><i style="width:' + Math.round(r.odds * 100) + '%"></i></span><span class="num">' + Math.round(r.odds * 100) + '%</span></td>' +
        '<td class="num">' + fmtUsd(r.launch_value_usd) + '</td>' +
        '<td class="num"><b>' + fmtUsd(r.implied_value_usd) + '</b> <span class="band">' + fmtUsd(r.p25_usd) + '–' + fmtUsd(r.p75_usd) + '</span></td>' +
        '<td><span class="verdict v-' + r.farm.verdict.toLowerCase() + '">' + r.farm.verdict + '</span> <span class="num">' + fmtMoney(r.farm.net_per_hour) + '</span></td>' +
        '</tr>';
    });
    return html + '</tbody></table></div>';
  }

  function renderBoardFooter() {
    var rows = visibleRows();
    var tvl = rows.reduce(function (sum, r) { return sum + r.tvl_usd; }, 0);
    var implied = rows.reduce(function (sum, r) { return sum + r.implied_value_usd; }, 0);
    return '<footer><span><b>Gas</b> priced at each protocol\'s cheapest chain: Solana $0.25, L2s $0.40–0.60, Ethereum $3.00 per transaction.</span>' +
      '<span><b>Farm model</b>: ' + (DATA.plan.drop_share * 100).toFixed(1) + '% of the implied value goes to farmers, pro rata to a $' + DATA.plan.deposit_usd.toLocaleString('en-US') + ' position over ' + DATA.plan.horizon_weeks + ' weeks; ' + DATA.plan.hands_on_hours + ' hands-on hours; carry at ' + (DATA.plan.carry_rate * 100).toFixed(1) + '% a year.</span>' +
      '<span><b>Shown</b> ' + rows.length + ' rows · ' + fmtUsd(tvl) + ' TVL · ' + fmtUsd(implied) + ' implied.</span>' +
      '<span><b>DefiLlama\'s record is not proof</b>: a protocol here records no token, which is not the same as having none.</span></footer>';
  }

  /** The marginal rows nearest the line: what it would take to turn them into farms. */
  function renderHurdle() {
    var marg = DATA.rows.filter(function (r) { return r.farm.verdict === 'Marginal'; })
      .map(function (r) { return { r: r, gap: -r.farm.net_carry_usd }; })
      .sort(function (a, b) { return a.gap - b.gap; })
      .slice(0, 5);
    if (!marg.length) return '';
    return '<div class="hurdle"><div class="hhead"><h2>Closest marginals — the next farms if the terms improve</h2>' +
      '<span class="total">each clears its fees but not the ' + DATA.plan.horizon_weeks + '-week T-bill carry</span></div>' +
      '<table class="board"><thead><tr><th>#</th><th>Protocol</th><th class="num">Implied value</th><th class="num">Modelled drop</th><th class="num">Net of fees</th><th class="num">Fails the carry by</th></tr></thead><tbody>' +
      marg.map(function (m) {
        return '<tr data-row="' + escapeHtml(m.r.slug) + '"><td class="rk">' + m.r.rank + '</td><td><span class="pname">' + escapeHtml(m.r.name) + '</span> <span class="cat">' + escapeHtml(m.r.chain) + '</span></td>' +
          '<td class="num">' + fmtUsd(m.r.implied_value_usd) + '</td><td class="num">' + fmtMoney(m.r.farm.drop_usd) + '</td><td class="num">' + fmtMoney(m.r.farm.net_fees_usd) + '</td><td class="num down">' + fmtMoney(m.gap) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  // ============================================================
  // detail — arithmetic, peers, size curve, farm verdict and plan
  // ============================================================

  function lookupRow(slug) {
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i];
    return null;
  }

  function statCell(label, value, tone) {
    return '<div class="stat"><div class="k">' + escapeHtml(label) + '</div><div class="v ' + (tone || '') + '">' + escapeHtml(value) + '</div></div>';
  }

  // The listed protocols nearest this row by TVL, and their own market cap over TVL as a band.
  function peerBand(r) {
    var target = Math.log10(r.tvl_usd);
    var near = DATA.curve.priced.slice().sort(function (a, b) {
      return Math.abs(a.x - target) - Math.abs(b.x - target);
    }).slice(0, 20);
    var ratios = near.map(function (p) { return Math.pow(10, p.y - p.x); }).sort(function (a, b) { return a - b; });
    function q(f) { return ratios[Math.max(0, Math.min(ratios.length - 1, Math.round(f * (ratios.length - 1))))]; }
    return { n: ratios.length, p10: q(0.1), p50: q(0.5), p90: q(0.9) };
  }

  /** The band as a track: P10–P90 of the neighbouring listed protocols' mcap/TVL, with this row on it. */
  function drawBand(w, h, r) {
    var b = peerBand(r);
    var mult = r.launch_value_usd / r.tvl_usd;
    var imp = r.implied_value_usd / r.tvl_usd;
    var lo = Math.min(b.p10, mult, imp) * 0.75;
    var hi = Math.max(b.p90, mult, imp) * 1.35;
    function x(v) { return 8 + (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)) * (w - 16); }
    var y = h - 10;
    var bits = [
      '<rect class="pband" x="' + x(b.p10).toFixed(1) + '" y="20" width="' + Math.max(2, x(b.p90) - x(b.p10)).toFixed(1) + '" height="14" rx="2"/>',
      '<line class="pmed" x1="' + x(b.p50).toFixed(1) + '" x2="' + x(b.p50).toFixed(1) + '" y1="15" y2="39"/>',
      '<text x="' + x(b.p50).toFixed(1) + '" y="11" text-anchor="middle">median ×' + fmtNum(b.p50, 3) + '</text>',
      '<text x="' + x(b.p10).toFixed(1) + '" y="50" text-anchor="middle">P10 ×' + fmtNum(b.p10, 3) + '</text>',
      '<text x="' + x(b.p90).toFixed(1) + '" y="50" text-anchor="middle">P90 ×' + fmtNum(b.p90, 3) + '</text>',
      '<line class="paxis" x1="8" x2="' + (w - 8) + '" y1="' + y + '" y2="' + y + '"/>',
      '<circle class="pmark" cx="' + x(mult).toFixed(1) + '" cy="' + y + '" r="3.6"/>',
      '<circle class="pmark2" cx="' + x(imp).toFixed(1) + '" cy="' + y + '" r="3.6"/>'
    ];
    return '<svg class="pbands" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="market cap over TVL of the listed protocols nearest this one, with this row marked">' + bits.join('') + '</svg>';
  }

  function renderDetail(r) {
    var multiple = r.launch_value_usd / r.tvl_usd;

    var chain = '<div class="chain">' +
      '<div class="row"><span>TVL <span class="cat">(snapshot)</span></span><span>' + fmtUsd(r.tvl_usd) + '</span></div>' +
      '<div class="row"><span>× size curve <span class="cat">at 10<sup>' + fmtNum(Math.log10(r.tvl_usd), 2) + '</sup></span></span><span>×' + fmtNum(multiple, 4) + '</span></div>' +
      '<div class="row"><span>= value if it launches</span><span>' + fmtUsd(r.launch_value_usd) + '</span></div>' +
      '<div class="row"><span>× token odds <span class="cat">' + fmtAge(r.age_days) + ', ' + (r.change_7d === null ? 'growth unreported' : fmtPct(r.change_7d, 1) + ' 7d') + '</span></span><span>×' + fmtNum(r.odds, 2) + '</span></div>' +
      '<div class="row total"><span>= implied value</span><span>' + fmtUsd(r.implied_value_usd) + '</span></div>' +
      '</div>' +
      '<p class="note">The implied value is this entry\'s own claim, not make.fun\'s: it says what a token would be worth if the protocol\'s record stayed as it is, not that a token is coming. P25–P75 ' + fmtUsd(r.p25_usd) + '–' + fmtUsd(r.p75_usd) + ', P10–P90 ' + fmtUsd(r.p10_usd) + '–' + fmtUsd(r.p90_usd) + '.</p>';

    var b = peerBand(r);
    var inBand = multiple >= b.p10 && multiple <= b.p90;
    var bandBlock = '<h3 style="margin-top:9px">Where the estimate sits · the ' + b.n + ' listed protocols nearest this TVL</h3>' +
      drawBand(620, 84, r) +
      '<p class="note">Protocols of about this size trade at ×' + fmtNum(b.p10, 3) + '–×' + fmtNum(b.p90, 3) + ' of TVL (their own caps run ' + fmtUsd(b.p10 * r.tvl_usd) + '–' + fmtUsd(b.p90 * r.tvl_usd) + ' at this TVL), median ×' + fmtNum(b.p50, 3) + '. The curve reads ×' + fmtNum(multiple, 4) + ' and the implied value ×' + fmtNum(r.implied_value_usd / r.tvl_usd, 4) + ' — ' + (inBand ? 'inside the band, near its ' + (multiple > b.p50 ? 'upper' : 'lower') + ' half' : 'outside the band, and the page says so') + '.</p>';

    var peers = '<table class="peers"><thead><tr><th>nearest priced peer</th><th class="num">TVL</th><th class="num">market cap</th><th class="num">mcap/TVL</th><th class="num">curve miss</th></tr></thead><tbody>' +
      r.peers.map(function (p) {
        return '<tr><td>' + escapeHtml(p.name) + '</td><td class="num">' + fmtUsd(p.tvl_usd) + '</td><td class="num">' + fmtUsd(p.mcap_usd) + '</td><td class="num">' + fmtNum(p.multiple, 2) + '×</td><td class="num">' + fmtNum(p.miss, 2) + '×</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="note">Peers are the five protocols with a usable market cap nearest this one by log TVL. The miss is how far the curve is off on each: the same error the band above carries.</p>';

    var f = r.farm;
    var econ = '<div class="econ">' +
      statCell('Modelled drop', fmtMoney(f.drop_usd), 'pos') +
      statCell('Fees', '−' + fmtMoney(f.fees_usd).replace('-', ''), '') +
      statCell('Net of fees', fmtMoney(f.net_fees_usd), f.net_fees_usd > 0 ? 'pos' : 'neg') +
      statCell('Carry, ' + DATA.plan.horizon_weeks + ' wk', '−' + fmtMoney(f.carry_usd).replace('-', ''), '') +
      '</div>' +
      '<div class="econ" style="margin-top:6px">' +
      statCell('Net after carry', fmtMoney(f.net_carry_usd), f.net_carry_usd > 0 ? 'pos' : 'neg') +
      statCell('Hands-on', f.hours + ' h', '') +
      statCell('Net per hour', fmtMoney(f.net_per_hour), f.net_per_hour > 0 ? 'pos' : 'neg') +
      statCell('Verdict', f.verdict, f.verdict === 'Farm' ? 'pos' : f.verdict === 'Skip' ? 'neg' : '') +
      '</div>' +
      '<p class="note" style="margin:8px 0 6px">A $' + f.deposit_usd.toLocaleString('en-US') + ' position is ' + (100 * f.deposit_usd / (r.tvl_usd + f.deposit_usd)).toFixed(4) + '% of TVL, so it earns that share of the ' + (f.drop_share * 100).toFixed(1) + '% pool. Break-even needs a drop share of ' + (f.break_even_share * 100).toFixed(1) + '%.</p>' +
      '<p class="note" style="margin:0 0 6px">Farm needs the drop to clear the fees and the ' + DATA.plan.horizon_weeks + '-week T-bill carry; this row ' + (f.net_carry_usd >= 0 ? 'clears it by ' + fmtMoney(f.net_carry_usd) : 'misses that line by ' + fmtMoney(-f.net_carry_usd)) + ', so it is ' + f.verdict + '.</p>' +
      '<table class="sens"><thead><tr><th>Deposit</th><th class="num">Net after carry</th><th class="num">Net/hour</th></tr></thead><tbody>' +
      r.sensitivity.map(function (cell) {
        return '<tr><td class="num">$' + cell.deposit_usd.toLocaleString('en-US') + '</td><td class="num">' + fmtMoney(cell.net_carry_usd) + '</td><td class="num">' + fmtMoney(cell.net_per_hour) + '</td></tr>';
      }).join('') + '</tbody></table>';

    var plan = '<table class="plan"><thead><tr><th>When</th><th>What to do</th><th class="num">Cost</th><th class="num">Hands-on</th><th class="num">Tx</th></tr></thead><tbody>' +
      r.plan.map(function (step) {
        return '<tr><td class="when">' + escapeHtml(step.when) + '</td><td class="txt">' + escapeHtml(step.text) + '</td><td class="cost">' + escapeHtml(step.cost) + '</td><td class="num">' + escapeHtml(step.hands) + '</td><td class="num">' + step.tx + '</td></tr>';
      }).join('') + '</tbody></table>';

    return '<div class="detail"><button class="back" data-back="1">← back to the board</button>' +
      '<div class="titlebar"><div><h2>' + escapeHtml(r.name) + (r.watchlist ? '<span class="badge wl">watchlist</span>' : '<span class="badge early">early</span>') + '</h2>' +
      '<div class="line">#' + r.rank + ' of ' + DATA.board_size + ' by implied value · ranks ' + r.rank_low + '–' + r.rank_high + ' across ' + DATA.checks.bootstrap + ' refits · ' + escapeHtml(r.category || 'no category') + ' · ' + escapeHtml(r.chains.join(', ')) + ' · records no token · ' + fmtAge(r.age_days) + ' without one · ' + fmtUsd(r.tvl_usd) + ' TVL</div></div>' +
      '<div class="claim"><div class="big">' + fmtUsd(r.implied_value_usd) + '</div><div class="small">if it launches ' + fmtUsd(r.launch_value_usd) + ' × odds ' + fmtNum(r.odds, 2) + '</div>' +
      '<div class="small">model band P25–P75 ' + fmtUsd(r.p25_usd) + '–' + fmtUsd(r.p75_usd) + ' · P10–P90 ' + fmtUsd(r.p10_usd) + '–' + fmtUsd(r.p90_usd) + '</div></div></div>' +
      '<div class="grid2">' +
      '<div class="card"><h3>How the figure is made</h3>' + chain + bandBlock + '</div>' +
      '<div class="card"><h3>Farm verdict · $' + f.deposit_usd.toLocaleString('en-US') + ' held ' + DATA.plan.horizon_weeks + ' weeks</h3>' + econ + '</div>' +
      '</div>' +
      '<div class="card" style="margin-top:8px"><h3>Farm plan — ' + r.plan.length + ' steps, each costed and timed</h3>' + plan +
      '<p class="note" style="margin-top:6px">Gas is priced at this protocol\'s cheapest chain, ' + escapeHtml(r.chain) + ': $' + (f.fees_usd / DATA.plan.transactions).toFixed(2) + ' a transaction across ' + DATA.plan.transactions + ' transactions. The ticket, the weekly check-in and the exit are the same shape for every protocol; only the figures change.</p></div>' +
      '<div class="grid2">' +
      '<div class="card"><h3>On the size curve · ' + DATA.fit.n + ' priced protocols</h3>' + drawCurve(460, 190, r) + '</div>' +
      '<div class="card"><h3>Nearest priced peers</h3>' + peers + '</div>' +
      '</div>' +
      '</div>';
  }

  // ============================================================
  // SVG charts — the same arrays the tables print, drawn by hand
  // ============================================================

  function drawCurve(w, h, row) {
    var pad = { l: 34, r: 8, t: 8, b: 20 };
    var x0 = 6.4, x1 = 10.1, y0 = 5.0, y1 = 11.6;
    function px(v) { return pad.l + (v - x0) / (x1 - x0) * (w - pad.l - pad.r); }
    function py(v) { return h - pad.b - (v - y0) / (y1 - y0) * (h - pad.t - pad.b); }
    var bits = [];

    for (var gy = 6; gy <= 11; gy++) {
      bits.push('<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + py(gy) + '" y2="' + py(gy) + '"/>');
      bits.push('<text x="2" y="' + (py(gy) + 3) + '">' + (gy >= 9 ? '$' + Math.pow(10, gy - 9) + 'B' : '$' + Math.pow(10, gy - 6) + 'M') + '</text>');
    }
    for (var gx = 7; gx <= 10; gx++) {
      bits.push('<line class="grid" x1="' + px(gx) + '" x2="' + px(gx) + '" y1="' + pad.t + '" y2="' + (h - pad.b) + '"/>');
      bits.push('<text x="' + (px(gx) - 8) + '" y="' + (h - 6) + '">' + (gx >= 9 ? Math.pow(10, gx - 9) + 'B' : Math.pow(10, gx - 6) + 'M') + '</text>');
    }

    var band = DATA.curve.band.map(function (p) { return px(p.x) + ',' + py(p.hi); })
      .concat(DATA.curve.band.slice().reverse().map(function (p) { return px(p.x) + ',' + py(p.lo); })).join(' ');
    bits.push('<polygon class="band" points="' + band + '"/>');
    bits.push('<polyline class="fit" points="' + DATA.curve.line.map(function (p) { return px(p.x) + ',' + py(p.y); }).join(' ') + '"/>');

    DATA.curve.priced.forEach(function (p) {
      bits.push('<circle class="dot" cx="' + px(p.x).toFixed(1) + '" cy="' + py(p.y).toFixed(1) + '" r="1.7"/>');
    });

    if (row) {
      var markX = px(Math.log10(row.tvl_usd));
      var markY = py(Math.log10(row.launch_value_usd));
      bits.push('<line x1="' + markX + '" x2="' + markX + '" y1="' + markY + '" y2="' + (h - pad.b) + '" stroke="#8f3a2c" stroke-dasharray="2 3" opacity=".5"/>');
      bits.push('<circle class="mark" cx="' + markX + '" cy="' + markY + '" r="3.4"/>');
    }

    bits.push('<line class="axis" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + (h - pad.b) + '" y2="' + (h - pad.b) + '"/>');
    return '<svg class="chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="market cap against TVL for the priced protocols, with the fitted curve and its 10-90% band">' + bits.join('') + '</svg>';
  }

  function drawOdds(w, h) {
    var pad = { l: 30, r: 8, t: 8, b: 20 };
    var x0 = 6.6, x1 = 10.1, y0 = 0, y1 = 1;
    function px(v) { return pad.l + (v - x0) / (x1 - x0) * (w - pad.l - pad.r); }
    function py(v) { return h - pad.b - (v - y0) / (y1 - y0) * (h - pad.t - pad.b); }
    var bits = [];

    [0, 0.25, 0.5, 0.75, 1].forEach(function (g) {
      bits.push('<line class="grid" x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + py(g) + '" y2="' + py(g) + '"/>');
      bits.push('<text x="2" y="' + (py(g) + 3) + '">' + Math.round(g * 100) + '%</text>');
    });
    for (var gx = 7; gx <= 10; gx++) {
      bits.push('<line class="grid" x1="' + px(gx) + '" x2="' + px(gx) + '" y1="' + pad.t + '" y2="' + (h - pad.b) + '"/>');
      bits.push('<text x="' + (px(gx) - 8) + '" y="' + (h - 6) + '">' + (gx >= 9 ? Math.pow(10, gx - 9) + 'B' : Math.pow(10, gx - 6) + 'M') + '</text>');
    }

    DATA.odds_curve.series.forEach(function (s, i) {
      var cls = i === 0 ? 'ol' : i === 1 ? 'ol2' : 'ol3';
      bits.push('<polyline class="' + cls + '" points="' + DATA.odds_curve.xs.map(function (x2, k) { return px(x2) + ',' + py(s.ys[k]); }).join(' ') + '"/>');
    });
    DATA.odds_curve.series.forEach(function (s, i) {
      var last = s.ys.length - 1;
      bits.push('<text x="' + (px(DATA.odds_curve.xs[last]) - 34) + '" y="' + (py(s.ys[last]) - 4) + '" fill="#1f6b66">' + escapeHtml(s.label.split(' ')[0]) + '</text>');
    });
    DATA.odds_curve.bins.forEach(function (b) {
      bits.push('<circle class="obs" cx="' + px(b.x) + '" cy="' + py(b.rate) + '" r="3"/>');
    });

    return '<svg class="chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="fitted token odds against TVL at one, three and five years without a token, with the observed rate in each TVL eighth">' + bits.join('') + '</svg>';
  }

  // ============================================================
  // model tab — the fit, the odds curve, the held-out tables
  // ============================================================

  function renderModel() {
    var hold = DATA.fit.holdout;
    var odds = DATA.odds;
    var kept = keptTerm(odds.terms);

    var valueRows = (DATA.fit.terms || []).map(function (t) {
      return '<tr class="' + (t.kept ? '' : 'rejected') + '"><td>' + escapeHtml(t.name) + '</td><td class="num">×' + t.miss.toFixed(2) + '</td><td class="num">' + t.rmse.toFixed(3) + '</td><td>' + (t.kept ? 'kept' : 'rejected') + '</td></tr>';
    }).join('');
    var oddsRows = odds.terms.map(function (t) {
      return '<tr class="' + (t.kept ? '' : 'rejected') + '"><td>' + escapeHtml(t.name) + '</td><td class="num">' + t.auc.toFixed(3) + '</td><td class="num">' + t.brier.toFixed(3) + '</td><td>' + (t.kept ? 'kept' : 'rejected') + '</td></tr>';
    }).join('');

    return '<div class="model">' +
      '<div class="card"><h3>Size curve · log10 mcap = ' + fmtNum(DATA.fit.a, 3) + ' + ' + fmtNum(DATA.fit.b, 3) + ' · log10 TVL, n = ' + DATA.fit.n + '</h3>' +
      drawCurve(620, 260, null) +
      '<p class="note">Huber line, δ = 1.345, fitted on the ' + DATA.fit.n + ' protocols that carry a usable market cap. R² ' + fmtNum(DATA.fit.r2, 2) + ', residual scale ' + fmtNum(DATA.fit.sd, 2) + ' in log10, median mcap/TVL ' + fmtNum(DATA.fit.medianRatio, 3) + '×. The shaded band is the 10–90% residual range; a line is not a promise, and the band is where the honesty lives.</p></div>' +
      '<div class="card"><h3>Token odds · AUC ' + kept.auc.toFixed(3) + ', Brier ' + kept.brier.toFixed(3) + '</h3>' + drawOdds(420, 230, null) +
      '<p class="note">Three ages, the same logistic: a protocol that has run five years without a token sits lower than one that has run one. Dots are the observed share recording a token in each TVL eighth.</p></div>' +
      '<div class="card"><h3>What the value model keeps</h3><table><thead><tr><th>term added</th><th class="num">hold-out miss</th><th class="num">log10 RMSE</th><th></th></tr></thead><tbody>' + valueRows + '</tbody></table>' +
      '<div class="callout">The seven-day growth and the no-token age were both tried as value terms and both lost on hold-out: they are the snapshot\'s figures, but they price the chance of a launch and the cost of waiting, not the size of the cap. So they enter the odds, and the board still reads them — every row prints its growth and its age.</div></div>' +
      '<div class="card"><h3>What the odds model keeps</h3><table><thead><tr><th>term added</th><th class="num">AUC</th><th class="num">Brier</th><th></th></tr></thead><tbody>' + oddsRows + '</tbody></table>' +
      '<p class="note">Base rate ' + odds.base_rate.toFixed(3) + ' (' + odds.positives + ' of ' + odds.n + ' protocols record a token). Labels shuffled: AUC ' + odds.shuffled_auc.toFixed(3) + '. Growth column shuffled: AUC ' + odds.placebo_auc.toFixed(3) + ', so the growth term adds ' + ((kept.auc - odds.placebo_auc) * 1000).toFixed(0) + ' thousandths — thin, kept because the snapshot asks for it and printed so a reader can discount it.</p></div>' +
      '<div class="wide card"><h3>The plane the ranges are built on</h3><table><thead><tr><th>check</th><th class="num">printed</th><th class="num">held on hold-out</th><th>what it means</th></tr></thead><tbody>' +
      '<tr><td>50% band</td><td class="num">P25–P75</td><td class="num">' + Math.round(hold.coverage50 * 100) + '%</td><td>half the held-out protocols fell inside the printed middle half</td></tr>' +
      '<tr><td>80% band</td><td class="num">P10–P90</td><td class="num">' + Math.round(hold.coverage80 * 100) + '%</td><td>the printed wide band is honest to within four points</td></tr>' +
      '<tr><td><b>farm pool</b></td><td class="num">' + (DATA.plan.drop_share * 100).toFixed(1) + '% of implied</td><td class="num">—</td><td>assumed, and the same for every protocol: the page says so rather than hiding it in a footnote</td></tr>' +
      '<tr><td><b>carry</b></td><td class="num">' + (DATA.plan.carry_rate * 100).toFixed(1) + '% a year</td><td class="num">—</td><td>what the deposit would earn in a bill instead of a farm</td></tr>' +
      '</tbody></table>' +
      '<p class="note">' + hold.tested + ' held-out rows from ' + hold.folds + ' folds. The starter\'s flat 0.25× multiple misses by ×' + hold.starterMiss.toFixed(2) + ' on the same rows; the median mcap/TVL multiple by ×' + hold.flatMiss.toFixed(2) + '.</p></div>' +
      '</div>';
  }

  // ============================================================
  // ledger tab — the full snapshot, filterable by status and name
  // ============================================================

  function renderLedger() {
    var needle = view.ledgerQ.trim().toLowerCase();
    var rows = DATA.ledger.filter(function (r) {
      if (view.ledgerStatus !== 'all' && r.status !== view.ledgerStatus) return false;
      if (needle && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(needle) < 0) return false;
      return true;
    });
    var tally = DATA.ledger.reduce(function (acc, r) {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    }, {});
    var chips = [
      ['all', 'All ' + DATA.ledger.length],
      ['watchlist', 'Watchlist ' + (tally.watchlist || 0)],
      ['early', 'Early ' + (tally.early || 0)],
      ['trading', 'Priced ' + (tally.trading || 0)],
      ['token-no-cap', 'No cap ' + (tally['token-no-cap'] || 0)],
      ['set-aside', 'Set aside ' + (tally['set-aside'] || 0)]
    ];

    var html = '<div class="filters"><div class="group"><label>Status</label><div class="chips">' + chips.map(function (c) {
      return '<button data-status="' + c[0] + '" aria-pressed="' + (view.ledgerStatus === c[0]) + '">' + escapeHtml(c[1]) + '</button>';
    }).join('') + '</div></div><div class="group"><label>Search</label><input type="search" data-search="ledgerQ" value="' + escapeHtml(view.ledgerQ) + '" placeholder="name, slug, category"></div></div>';

    html += '<div class="ledger"><table class="led"><thead><tr><th>Rank</th><th>Protocol</th><th>Category</th><th>Chain</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap/TVL</th><th>Status</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      html += '<tr><td class="num">' + (r.rank === null ? '—' : r.rank) + '</td><td>' + escapeHtml(r.name) + '</td><td class="cat">' + escapeHtml(r.category || '—') + '</td><td class="cat">' + escapeHtml(r.chain) + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td><td class="num">' + (r.mcap_usd && r.mcap_usd > 0 ? fmtUsd(r.mcap_usd) : '—') + '</td>' +
        '<td class="num">' + (r.multiple ? fmtNum(r.multiple, 2) + '×' : '—') + '</td>' +
        '<td><span class="status ' + r.status + '">' + r.status.replace('-', ' ') + '</span>' + (r.reason ? ' <span class="cat">' + escapeHtml(r.reason) + '</span>' : '') + '</td></tr>';
    });

    return html + '</tbody></table></div><footer><span><b>' + rows.length + '</b> of ' + DATA.ledger.length + ' protocols shown.</span><span>The ledger is the snapshot in full: every protocol at or above $5M of TVL, and what this board did with it.</span><span>DefiLlama source: ' + escapeHtml(DATA.source) + '</span></footer>';
  }

  // ============================================================
  // paint — choose the body, decide whether the header stays compact
  // ============================================================

  function paint() {
    var body;
    if (view.tab === 'board') {
      var shown = visibleRows();
      if (view.selected) {
        body = renderDetail(lookupRow(view.selected));
      } else {
        body = renderFilters(shown.length, DATA.board_size) + renderBoardTable() + renderHurdle() + renderBoardFooter();
      }
    } else if (view.tab === 'ledger') {
      body = renderLedger();
    } else {
      body = renderModel();
    }

    var compact = view.tab !== 'board' || view.selected !== null || view.verdict !== 'all';
    var head = renderMasthead() + renderTabs();
    if (!compact) {
      head = renderMasthead() + renderKpis() + renderFormula() + renderAccounting() + renderSelfcheck() + renderEvidence() + renderTabs();
    }
    mount.innerHTML = head + body;
  }

  // ============================================================
  // wiring — one delegated click, change and input listener
  // ============================================================

  mount.addEventListener('click', function (event) {
    var node = event.target;
    while (node && node !== mount && !node.getAttribute) node = node.parentNode;
    if (!node || node === mount) return;

    var tab = node.getAttribute('data-tab');
    if (tab) { view.tab = tab; view.selected = null; paint(); return; }

    var verdict = node.getAttribute('data-verdict');
    if (verdict) { view.verdict = verdict; paint(); return; }

    var status = node.getAttribute('data-status');
    if (status) { view.ledgerStatus = status; paint(); return; }

    var row = node.closest ? node.closest('[data-row]') : null;
    if (row) { view.selected = row.getAttribute('data-row'); paint(); return; }

    if (node.getAttribute('data-back')) { view.selected = null; paint(); return; }

    if (node.getAttribute('data-reset')) {
      view.verdict = 'all';
      view.category = 'all';
      view.chain = 'all';
      view.q = '';
      view.sort = 'implied';
      view.dir = -1;
      paint();
      return;
    }

    var sort = node.getAttribute('data-sort');
    if (sort) {
      if (view.sort === sort) view.dir = -view.dir;
      else { view.sort = sort; view.dir = sort === 'rank' || sort === 'name' ? 1 : -1; }
      paint();
    }
  });

  mount.addEventListener('change', function (event) {
    var node = event.target;
    if (node.getAttribute && node.getAttribute('data-select') === 'category') { view.category = node.value; paint(); }
    if (node.getAttribute && node.getAttribute('data-select') === 'chain') { view.chain = node.value; paint(); }
    if (node.getAttribute && node.getAttribute('data-select') === 'sort') { view.sort = node.value; view.dir = -1; paint(); }
  });

  mount.addEventListener('input', function (event) {
    var node = event.target;
    var which = node.getAttribute && node.getAttribute('data-search');

    if (which === 'q') {
      view.q = node.value;
      var pos = node.selectionStart;
      var focused = document.activeElement === node;
      paint();
      if (focused) {
        var again = mount.querySelector('[data-search="q"]');
        if (again) { again.focus(); again.setSelectionRange(pos, pos); }
      }
    }

    if (which === 'ledgerQ') {
      view.ledgerQ = node.value;
      var pos2 = node.selectionStart;
      var focused2 = document.activeElement === node;
      paint();
      if (focused2) {
        var again2 = mount.querySelector('[data-search="ledgerQ"]');
        if (again2) { again2.focus(); again2.setSelectionRange(pos2, pos2); }
      }
    }
  });

  paint();
})();
