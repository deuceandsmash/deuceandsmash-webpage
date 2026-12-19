/* Live progress charts for the groups tournament. Returns SVG/HTML strings, no dependencies except groups-engine.js. */
(function (root) {
  'use strict';
  var E = root.GroupsEngine || (typeof require !== 'undefined' ? require('./groups-engine.js') : null);
  var COLORS = ['#e8ff3b', '#3bffe8', '#ff6b35', '#b388ff', '#4dff91', '#ff5d8f'];
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  function groupDone(fixtures, L) {
    return fixtures.filter(function (f) { return f.kind === 'group' && f.group === L && E.isDone(f); })
      .sort(function (a, b) { return (a.scoredAt || 0) - (b.scoredAt || 0) || a.n - b.n; });
  }

  /** Rank of every team in a group after each finished group match: {steps, ids, ranks:{id:[...]}} */
  function rankHistory(teams, fixtures, L) {
    var done = groupDone(fixtures, L), ids = Object.keys(teams).filter(function (i) { return i.charAt(0) === L; })
      .sort(function (a, b) { return +a.slice(1) - +b.slice(1); });
    var ranks = {}; ids.forEach(function (i) { ranks[i] = []; });
    for (var k = 1; k <= done.length; k++) {
      E.standings(teams, done.slice(0, k), L).forEach(function (r) { ranks[r.id].push(r.pos); });
    }
    return { steps: done.length, ids: ids, ranks: ranks };
  }

  function rankChart(teams, fixtures, L, total) {
    var h = rankHistory(teams, fixtures, L), n = h.ids.length;
    var W = 560, H = 270, pl = 34, pr = 44, pt = 16, pb = 30;
    var X = function (k) { return pl + (k - 1) * (W - pl - pr) / Math.max(1, (total || 15) - 1); };
    var Y = function (r) { return pt + (r - 1) * (H - pt - pb) / Math.max(1, n - 1); };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Group ' + L + ' ranking after each match">';
    for (var r = 1; r <= n; r++) s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + Y(r) + '" y2="' + Y(r) + '" stroke="#2a2a2a"/><text x="' + (pl - 10) + '" y="' + (Y(r) + 4) + '" fill="#888" font-size="11" text-anchor="end">' + r + '</text>';
    for (var k = 1; k <= (total || 15); k += 2) s += '<text x="' + X(k) + '" y="' + (H - 10) + '" fill="#888" font-size="11" text-anchor="middle">' + k + '</text>';
    s += '<text x="' + ((W + pl - pr) / 2) + '" y="' + (H - 0) + '" fill="#666" font-size="10" text-anchor="middle">matches played in Group ' + L + '</text>';
    if (!h.steps) return s + '<text x="' + (W / 2) + '" y="' + (H / 2) + '" fill="#888" font-size="13" text-anchor="middle">Lines appear as scores come in</text></svg>';
    h.ids.forEach(function (id, i) {
      var col = COLORS[i % COLORS.length], pts = h.ranks[id].map(function (rk, k) { return X(k + 1) + ',' + Y(rk); });
      s += '<polyline fill="none" stroke="' + col + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="' + pts.join(' ') + '"/>';
      var last = h.ranks[id].length - 1;
      s += '<circle cx="' + X(last + 1) + '" cy="' + Y(h.ranks[id][last]) + '" r="4.5" fill="' + col + '"/><text x="' + (X(last + 1) + 9) + '" y="' + (Y(h.ranks[id][last]) + 4) + '" fill="' + col + '" font-size="11" font-weight="700">' + id + '</text>';
    });
    return s + '</svg>';
  }

  function legend(teams, L) {
    return Object.keys(teams).filter(function (i) { return i.charAt(0) === L; }).sort(function (a, b) { return +a.slice(1) - +b.slice(1); })
      .map(function (id, i) { return '<span style="display:inline-flex;align-items:center;gap:6px;margin:3px 12px 3px 0;font-size:12px"><i style="width:10px;height:10px;border-radius:50%;background:' + COLORS[i % COLORS.length] + '"></i><b>' + id + '</b> ' + esc(E.teamName(teams, id)) + '</span>'; }).join('');
  }

  /** Horizontal bars. rows: [{id,label,value}] */
  function bars(rows, opts) {
    opts = opts || {}; var W = 560, rh = 28, H = rows.length * rh + 8, lw = 40, rw = 40;
    var max = Math.max.apply(null, rows.map(function (r) { return Math.abs(r.value); }).concat([1]));
    var neg = rows.some(function (r) { return r.value < 0; }), zero = neg ? lw + (W - lw - rw) / 2 : lw, half = neg ? (W - lw - rw) / 2 : (W - lw - rw);
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%">';
    rows.forEach(function (r, i) {
      var y = 4 + i * rh, w = Math.abs(r.value) / max * (half - 34), x = r.value < 0 ? zero - w : zero, col = opts.colorBy ? COLORS[r.ci % COLORS.length] : (r.value < 0 ? '#ff6b35' : '#4dff91');
      s += '<text x="' + (lw - 8) + '" y="' + (y + 17) + '" fill="#f0f0f0" font-size="12" font-weight="700" text-anchor="end">' + r.id + '</text>';
      s += '<rect x="' + x + '" y="' + (y + 4) + '" width="' + Math.max(2, w) + '" height="' + (rh - 10) + '" rx="4" fill="' + col + '"/>';
      s += '<text x="' + (r.value < 0 ? x - 6 : x + w + 6) + '" y="' + (y + 17) + '" fill="#f0f0f0" font-size="12" text-anchor="' + (r.value < 0 ? 'end' : 'start') + '">' + (opts.signed && r.value > 0 ? '+' : '') + r.value + '</text>';
    });
    if (neg) s += '<line x1="' + zero + '" x2="' + zero + '" y1="0" y2="' + H + '" stroke="#555"/>';
    return s + '</svg>';
  }
  function winBars(teams, fixtures, L) {
    return bars(E.standings(teams, fixtures, L).map(function (r) { return { id: r.id, value: r.W, ci: +r.id.slice(1) - 1 }; }), { colorBy: true });
  }
  function gdBars(teams, fixtures, L) {
    return bars(E.standings(teams, fixtures, L).map(function (r) { return { id: r.id, value: r.GD }; }), { signed: true });
  }

  /** Last results as dots, oldest first: W green, L orange. */
  function form(teams, fixtures, id) {
    var res = fixtures.filter(function (f) { return f.kind === 'group' && E.isDone(f) && (f.t1 === id || f.t2 === id); })
      .sort(function (a, b) { return (a.scoredAt || 0) - (b.scoredAt || 0) || a.n - b.n; })
      .map(function (f) { var won = (f.t1 === id) === (f.g1 > f.g2); return '<i title="' + f.g1 + '-' + f.g2 + '" style="display:inline-block;width:14px;height:14px;border-radius:50%;margin-right:4px;background:' + (won ? '#4dff91' : '#ff6b35') + '"></i>'; });
    return res.join('') || '<span style="color:#888">no matches yet</span>';
  }

  function stats(teams, fixtures) {
    var all = fixtures.filter(function (f) { return f.kind === 'group'; }), done = fixtures.filter(E.isDone);
    var gdone = all.filter(E.isDone), games = 0, big = null, close = 0;
    gdone.forEach(function (f) {
      games += f.g1 + f.g2;
      var m = Math.abs(f.g1 - f.g2); if (!big || m > big.m) big = { m: m, f: f };
      if (m === 1) close++;
    });
    return { played: done.length, total: fixtures.length, leaguePlayed: gdone.length, leagueTotal: all.length, games: games, big: big, close: close };
  }

  function progressHTML(teams, fixtures) {
    var st = stats(teams, fixtures), pct = st.total ? Math.round(st.played / st.total * 100) : 0;
    var tn = function (id) { return esc(E.teamName(teams, id)); };
    var bigTxt = '-';
    if (st.big) { var f = st.big.f, w = f.g1 > f.g2 ? f.t1 : f.t2, l = f.g1 > f.g2 ? f.t2 : f.t1; bigTxt = tn(w) + ' ' + Math.max(f.g1, f.g2) + '–' + Math.min(f.g1, f.g2) + ' ' + tn(l); }
    var html = '<div class="card"><h3>Tournament progress</h3>' +
      '<div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px"><span><b style="font-size:26px">' + st.played + '</b> of ' + st.total + ' matches played</span><span style="color:#888">' + pct + '%</span></div>' +
      '<div style="height:12px;border-radius:8px;background:#2a2a2a;overflow:hidden"><div style="height:100%;width:' + pct + '%;background:linear-gradient(90deg,#e8ff3b,#4dff91)"></div></div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:14px">' +
      '<div class="stat"><b>' + st.leaguePlayed + '/' + st.leagueTotal + '</b><span>league matches</span></div>' +
      '<div class="stat"><b>' + st.games + '</b><span>games played</span></div>' +
      '<div class="stat"><b>' + st.close + '</b><span>4–3 nail-biters</span></div>' +
      '<div class="stat" style="grid-column:span 2"><b style="font-size:14px">' + bigTxt + '</b><span>biggest win</span></div></div></div>';
    Object.keys(E.groupSizes(teams)).sort().forEach(function (L) {
      var total = fixtures.filter(function (f) { return f.kind === 'group' && f.group === L; }).length;
      html += '<div class="card"><h3>Group ' + L + ': the climb</h3><p style="color:#888;font-size:12px;margin:-4px 0 6px">Table position after every match. 1 is the top. Lines move as scores are entered.</p>' + rankChart(teams, fixtures, L, total) + '<div style="margin-top:6px">' + legend(teams, L) + '</div></div>' +
        '<div class="tg"><div class="card"><h3>Group ' + L + ': wins</h3>' + winBars(teams, fixtures, L) + '</div><div class="card"><h3>Group ' + L + ': game difference</h3>' + gdBars(teams, fixtures, L) + '</div></div>' +
        '<div class="card"><h3>Group ' + L + ': form</h3>' + Object.keys(teams).filter(function (i) { return i.charAt(0) === L; }).sort(function (a, b) { return +a.slice(1) - +b.slice(1); }).map(function (id) {
          return '<div style="display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid #2a2a2a"><b style="width:30px">' + id + '</b><span style="flex:1;font-size:13px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + tn(id) + '</span><span>' + form(teams, fixtures, id) + '</span></div>'; }).join('') + '</div>';
    });
    return html;
  }
  var CSS = '.stat{background:#161616;border:1px solid #2a2a2a;border-radius:10px;padding:10px 12px}.stat b{display:block;font-size:22px}.stat span{font-size:11px;color:#888}';
  var api = { rankHistory: rankHistory, rankChart: rankChart, winBars: winBars, gdBars: gdBars, form: form, stats: stats, progressHTML: progressHTML, CSS: CSS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GroupsCharts = api;
})(typeof window !== 'undefined' ? window : this);
