/* Groups + placement engine for D&S tournaments.
 * Pure functions, no DOM or Firebase, so the same code runs in the admin page, the live page and the tests.
 *
 * Model
 *  teams:    { A1: {p1, p2}, A2: {...}, B1: {...} }   the id is the group letter plus the seed (A1 = top seed of Group A)
 *  fixtures: [ { n, slot, time, court, stage, kind:'group'|'place', group, t1, t2, r1, r2, label, g1, g2 } ]
 *            group fixtures carry team ids in t1/t2; placement fixtures carry references in r1/r2:
 *            { type:'pos', group:'A', pos:3 }  or  { type:'loser', match:23 }
 *  Scoring: race to `target` games (default 4); at 3-3 one deciding point is played, so the result is entered as 4-3.
 */
(function (root) {
  'use strict';

  var DEFAULTS = { courts: 2, matchMinutes: 15, startTime: '18:00', matchesPerTeam: 4, target: 4 };

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function fmtTime(startTime, addMinutes) {
    var p = String(startTime || '18:00').split(':');
    var total = (parseInt(p[0], 10) || 0) * 60 + (parseInt(p[1], 10) || 0) + addMinutes;
    var h = Math.floor(total / 60) % 24, m = total % 60;
    var ap = h >= 12 ? 'PM' : 'AM', h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + ':' + (m < 10 ? '0' + m : m) + ' ' + ap;
  }

  /** Group letters and sizes from a teams map. */
  function groupSizes(teams) {
    var sizes = {};
    Object.keys(teams || {}).forEach(function (id) {
      var g = id.charAt(0);
      sizes[g] = (sizes[g] || 0) + 1;
    });
    return sizes;
  }

  /** Round robin by the circle method. Returns rounds of [seedIndexA, seedIndexB] pairs (0-based seeds). */
  function circleRounds(n) {
    var m = n % 2 === 0 ? n : n + 1;                  // add a dummy for an odd count
    var arr = []; for (var i = 0; i < m; i++) arr.push(i);
    var rounds = [];
    for (var r = 0; r < m - 1; r++) {
      var pairs = [];
      for (var k = 0; k < m / 2; k++) {
        var a = arr[k], b = arr[m - 1 - k];
        if (a < n && b < n) pairs.push([Math.min(a, b), Math.max(a, b)]);
      }
      rounds.push(pairs);
      arr.splice(1, 0, arr.pop());                     // rotate everything except the first
    }
    return rounds;
  }

  /** The group matches for one group, as seed-index pairs, with the rounds dropped that keep each team to `perTeam` matches. */
  function groupPairs(n, perTeam) {
    var rounds = circleRounds(n);
    var full = rounds.length;                           // n-1 for even n, n for odd n
    var want = Math.min(perTeam, n - 1);
    // Odd groups: every team has one bye, so everyone already plays n-1 matches.
    if (n % 2 === 1) want = n - 1;
    var drop = n % 2 === 1 ? 0 : full - want;
    var keep = rounds.slice();
    // Drop the rounds holding the top seeds' meeting first (seed 1 v seed 2, then 3 v 4, ...), so the top seeds meet in the placement round.
    for (var d = 0; d < drop; d++) {
      var found = -1;
      for (var s = 0; s + 1 < n && found < 0; s += 2) {
        for (var r = 0; r < keep.length; r++) {
          if (keep[r].some(function (p) { return p[0] === s && p[1] === s + 1; })) { found = r; break; }
        }
      }
      if (found < 0) found = keep.length - 1;
      keep.splice(found, 1);
    }
    var out = [];
    keep.forEach(function (round) { round.forEach(function (p) { out.push(p); }); });
    return out;
  }

  /** Order the group matches into slots so that no team plays in back to back slots where it can be avoided. */
  function orderIntoSlots(matches, courts, seed) {
    var M = matches.length;
    if (M <= courts) return matches.slice();
    var rnd = mulberry32(seed || 1);
    var order = matches.slice();
    function cost(ord) {
      var c = 0, slots = [];
      for (var i = 0; i < ord.length; i += courts) slots.push(ord.slice(i, i + courts));
      var teamsIn = slots.map(function (sl) {
        var set = {}; sl.forEach(function (m) {
          set[m.t1] = (set[m.t1] || 0) + 1; set[m.t2] = (set[m.t2] || 0) + 1;
        });
        return set;
      });
      for (var s = 0; s < teamsIn.length; s++) {
        Object.keys(teamsIn[s]).forEach(function (t) {
          if (teamsIn[s][t] > 1) c += 1000;                              // one team on two courts at once
          if (s + 1 < teamsIn.length && teamsIn[s + 1][t]) c += 10;      // back to back
          if (s + 2 < teamsIn.length && teamsIn[s + 2][t]) c += 1;       // one slot rest only
        });
      }
      return c;
    }
    var cur = cost(order), best = order.slice(), bestC = cur, T = 6;
    for (var it = 0; it < 60000; it++) {
      var i = Math.floor(rnd() * M), j = Math.floor(rnd() * M);
      if (i === j) continue;
      var tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      var c2 = cost(order);
      if (c2 <= cur || rnd() < Math.exp((cur - c2) / T)) {
        cur = c2;
        if (c2 < bestC) { bestC = c2; best = order.slice(); if (bestC === 0) break; }
      } else {
        tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      }
      T = Math.max(0.05, T * 0.9998);
    }
    return best;
  }

  /**
   * Order one group's matches into consecutive slots (one match a slot on the group's own court).
   * No team plays two slots in a row, and each team's matches are spread as evenly as possible.
   */
  function orderOneGroup(matches, seed) {
    var M = matches.length, rnd = mulberry32(seed || 11);
    var order = matches.map(function (_, i) { return i; });
    function cost(ord) {
      var plays = {}, c = 0;
      ord.forEach(function (mi, slot) {
        [matches[mi].t1, matches[mi].t2].forEach(function (t) { (plays[t] = plays[t] || []).push(slot); });
      });
      Object.keys(plays).forEach(function (t) {
        var sl = plays[t], gaps = [sl[0] + 1];
        for (var k = 1; k < sl.length; k++) gaps.push(sl[k] - sl[k - 1]);
        gaps.push(M - sl[sl.length - 1]);
        var mean = M / gaps.length;
        for (var g = 0; g < gaps.length; g++) {
          if (g > 0 && g < gaps.length - 1 && gaps[g] === 1) c += 1000;     // back to back
          c += (gaps[g] - mean) * (gaps[g] - mean);
        }
      });
      return c;
    }
    var cur = cost(order), best = order.slice(), bestC = cur, T = 5;
    for (var it = 0; it < 120000; it++) {
      var i = Math.floor(rnd() * M), j = Math.floor(rnd() * M);
      if (i === j) continue;
      var tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      var c2 = cost(order);
      if (c2 <= cur || rnd() < Math.exp((cur - c2) / T)) { cur = c2; if (c2 < bestC) { bestC = c2; best = order.slice(); } }
      else { tmp = order[i]; order[i] = order[j]; order[j] = tmp; }
      T = Math.max(0.02, T * 0.99993);
    }
    return best.map(function (mi) { return matches[mi]; });
  }

  /**
   * Build the full fixture list from the team slots.
   * Supports two groups (A and B) whose sizes differ by at most one.
   */
  function buildFixtures(teams, opts) {
    var o = Object.assign({}, DEFAULTS, opts || {});
    var sizes = groupSizes(teams);
    var letters = Object.keys(sizes).sort();
    if (letters.length !== 2) throw new Error('Two groups (A and B) are needed.');
    var nA = sizes[letters[0]], nB = sizes[letters[1]];
    if (nA < 3 || nB < 3) throw new Error('Each group needs at least 3 teams.');
    if (Math.abs(nA - nB) > 1) throw new Error('Group sizes can differ by one team at most.');

    var groupMatches = [];
    letters.forEach(function (L) {
      groupPairs(sizes[L], o.matchesPerTeam).forEach(function (p) {
        groupMatches.push({ kind: 'group', group: L, stage: 'Group ' + L, t1: L + (p[0] + 1), t2: L + (p[1] + 1) });
      });
    });
    var perGroupCourt = o.courts === 2 && (o.courtPerGroup === true || (o.courtPerGroup == null && o.knockout === 'semis'));
    var ordered = perGroupCourt ? [] : orderIntoSlots(groupMatches, o.courts, o.seed || 7);

    var fixtures = [];
    var n = 0;
    function push(f, slot, courtIdx) {
      n += 1;
      f.n = n; f.slot = slot; f.court = 'Court ' + (courtIdx + 1);
      f.time = fmtTime(o.startTime, slot * o.matchMinutes);
      fixtures.push(f);
    }
    var slot = 0;
    if (perGroupCourt) {
      // Group A always on Court 1 and Group B on Court 2, both running in parallel from the first slot.
      var seqA = orderOneGroup(groupMatches.filter(function (m) { return m.group === letters[0]; }), o.seed || 11);
      var seqB = orderOneGroup(groupMatches.filter(function (m) { return m.group === letters[1]; }), (o.seed || 11) + 1);
      var rounds = Math.max(seqA.length, seqB.length);
      for (var r = 0; r < rounds; r++) {
        if (seqA[r]) push(seqA[r], r, 0);
        if (seqB[r]) push(seqB[r], r, 1);
      }
      slot = rounds;
    } else {
      for (var i = 0; i < ordered.length; i++) {
        push(ordered[i], Math.floor(i / o.courts), i % o.courts);
      }
      slot = Math.ceil(ordered.length / o.courts);
    }

    // Placement matches: A_k v B_k for each position, played lowest position first so the final is last.
    if (o.knockout === 'semis') {
      // Top two of each group go through: A1 v B2 and B1 v A2, then the final and the 3rd place match.
      var LA = letters[0], LB = letters[1], fm = o.finalMinutes || 25, base = fixtures.length;
      var sf1 = { kind: 'place', group: null, stage: 'Semifinal 1', label: 'Semifinal 1', target: o.target, semi: true,
        r1: { type: 'pos', group: LA, pos: 1 }, r2: { type: 'pos', group: LB, pos: 2 } };
      var sf2 = { kind: 'place', group: null, stage: 'Semifinal 2', label: 'Semifinal 2', target: o.target, semi: true,
        r1: { type: 'pos', group: LB, pos: 1 }, r2: { type: 'pos', group: LA, pos: 2 } };
      push(sf1, slot, 0); push(sf2, slot, 1 % o.courts);
      var fin = { kind: 'place', group: null, stage: 'Final', label: 'Final', target: o.finalTarget || 6, minutes: fm,
        r1: { type: 'winner', match: sf1.n }, r2: { type: 'winner', match: sf2.n }, koRank: [1, 2] };
      var th = { kind: 'place', group: null, stage: '3rd place', label: '3rd place', target: o.finalTarget || 6, minutes: fm,
        r1: { type: 'loser', match: sf1.n }, r2: { type: 'loser', match: sf2.n }, koRank: [3, 4] };
      push(fin, slot + 1, 0); push(th, slot + 1, 1 % o.courts);
      fixtures.forEach(function (f) { f.g1 = null; f.g2 = null; });
      return fixtures;
    }
    var shared = Math.min(nA, nB);
    var place = [];
    for (var p = shared; p >= 1; p--) {
      place.push({
        kind: 'place', group: null,
        stage: p === 1 ? 'Final' : ordinal(2 * p - 1) + ' place',
        label: p === 1 ? 'Final' : ordinal(2 * p - 1) + ' place',
        r1: { type: 'pos', group: letters[0], pos: p }, r2: { type: 'pos', group: letters[1], pos: p }, pos: p
      });
    }
    var extraGroup = nA === nB ? null : (nA > nB ? letters[0] : letters[1]);
    // Placement ordering: lowest position first (9th before 7th, ...), final in the last slot.
    var idx = 0;
    var placeFixtureNumbers = {};
    place.forEach(function (f) {
      push(f, slot + Math.floor(idx / o.courts), idx % o.courts);
      placeFixtureNumbers[f.pos] = f.n;
      idx++;
    });
    if (extraGroup) {
      // The extra team plays the loser of the lowest shared placement match, so that team plays one more match.
      var lowest = placeFixtureNumbers[shared];
      fixtures.filter(function (f) { return f.n === lowest; })[0].feeds = true;   // its loser plays on
      var ex = {
        kind: 'place', group: null, stage: ordinal(2 * shared) + ' place', label: ordinal(2 * shared) + ' place',
        r1: { type: 'pos', group: extraGroup, pos: shared + 1 }, r2: { type: 'loser', match: lowest }, pos: shared + 0.5
      };
      // Put it in the last slot, which comes after the lowest placement match (played in the first placement slot).
      var lastSlot = slot + Math.floor((idx - 1) / o.courts);
      var used = fixtures.filter(function (f) { return f.slot === lastSlot; }).length;
      if (used >= o.courts) { lastSlot += 1; used = 0; }
      push(ex, lastSlot, used);
    }
    fixtures.forEach(function (f) { f.g1 = null; f.g2 = null; });
    return fixtures;
  }

  /** Is a score a valid race-to-target result? Winner on `target`, the other side below it. */
  function validScore(g1, g2, target) {
    target = target || DEFAULTS.target;
    if (!Number.isInteger(g1) || !Number.isInteger(g2) || g1 < 0 || g2 < 0) return false;
    return (g1 === target && g2 < target) || (g2 === target && g1 < target);
  }

  function isDone(f) { return f && f.g1 != null && f.g2 != null && f.g1 !== f.g2; }

  /** Standings for one group letter: sorted rows with P, W, L, GF, GA, GD. */
  function standings(teams, fixtures, letter) {
    var ids = Object.keys(teams).filter(function (id) { return id.charAt(0) === letter; })
      .sort(function (a, b) { return parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10); });
    var row = {};
    ids.forEach(function (id, i) { row[id] = { id: id, seed: i, P: 0, W: 0, L: 0, GF: 0, GA: 0, GD: 0 }; });
    var h2h = {};
    fixtures.forEach(function (f) {
      if (f.kind !== 'group' || f.group !== letter || !isDone(f)) return;
      var a = row[f.t1], b = row[f.t2];
      a.P++; b.P++; a.GF += f.g1; a.GA += f.g2; b.GF += f.g2; b.GA += f.g1;
      if (f.g1 > f.g2) { a.W++; b.L++; h2h[f.t1 + '>' + f.t2] = true; } else { b.W++; a.L++; h2h[f.t2 + '>' + f.t1] = true; }
    });
    var rows = ids.map(function (id) { var r = row[id]; r.GD = r.GF - r.GA; return r; });
    rows.sort(function (x, y) {
      return (y.W - x.W) || (y.GD - x.GD) || (y.GF - x.GF) ||
        (h2h[x.id + '>' + y.id] ? -1 : h2h[y.id + '>' + x.id] ? 1 : 0) || (x.seed - y.seed);
    });
    rows.forEach(function (r, i) { r.pos = i + 1; });
    return rows;
  }

  function groupComplete(fixtures, letter) {
    var gf = fixtures.filter(function (f) { return f.kind === 'group' && f.group === letter; });
    return gf.length > 0 && gf.every(isDone);
  }

  /** Resolve a placement reference to a team id, or null while it is still open. */
  function resolveRef(ref, teams, fixtures) {
    if (!ref) return null;
    if (ref.type === 'pos') {
      if (!groupComplete(fixtures, ref.group)) return null;
      var rows = standings(teams, fixtures, ref.group);
      return rows[ref.pos - 1] ? rows[ref.pos - 1].id : null;
    }
    if (ref.type === 'loser' || ref.type === 'winner') {
      var m = fixtures.filter(function (f) { return f.n === ref.match; })[0];
      if (!m || !isDone(m)) return null;
      var a = resolveRef(m.r1, teams, fixtures), b = resolveRef(m.r2, teams, fixtures);
      if (!a || !b) return null;
      var firstWon = m.g1 > m.g2;
      return ref.type === 'winner' ? (firstWon ? a : b) : (firstWon ? b : a);
    }
    return null;
  }

  /** Team ids playing in a fixture (null where still to be decided). */
  function sides(f, teams, fixtures) {
    if (f.kind === 'group') return [f.t1, f.t2];
    return [resolveRef(f.r1, teams, fixtures), resolveRef(f.r2, teams, fixtures)];
  }

  function refText(ref, fixtures) {
    if (!ref) return 'TBD';
    if (ref.type === 'pos') return 'Group ' + ref.group + ' ' + ordinal(ref.pos);
    if (ref.type === 'loser') return 'Loser of match ' + ref.match;
    if (ref.type === 'winner') return 'Winner of match ' + ref.match;
    return 'TBD';
  }

  function teamName(teams, id) {
    var t = teams && teams[id];
    if (!t) return id || 'TBD';
    var names = [t.p1, t.p2].filter(Boolean);
    return names.length ? names.join(' / ') : id;
  }

  /** Winner team id of a finished fixture, else null. */
  function winnerOf(f, teams, fixtures) {
    if (!isDone(f)) return null;
    var s = sides(f, teams, fixtures);
    return f.g1 > f.g2 ? s[0] : s[1];
  }

  /** Final ranking once everything is played: array of {rank, id}. Best effort, skips undecided places. */
  function finalRanking(teams, fixtures) {
    var out = [];
    fixtures.filter(function (f) { return f.kind === 'place'; }).forEach(function (f) {
      if (!isDone(f)) return;
      if (f.semi) return;
      var s = sides(f, teams, fixtures);
      if (!s[0] || !s[1]) return;
      if (f.koRank) {
        out.push({ rank: f.koRank[0], id: f.g1 > f.g2 ? s[0] : s[1] });
        out.push({ rank: f.koRank[1], id: f.g1 > f.g2 ? s[1] : s[0] });
        return;
      }
      var hi = Math.floor(f.pos) * 2 - 1;                     // first rank decided by this match
      if (f.pos % 1 !== 0) hi = Math.floor(f.pos) * 2;        // the extra match decides the last two ranks
      var win = f.g1 > f.g2 ? s[0] : s[1], lose = f.g1 > f.g2 ? s[1] : s[0];
      out.push({ rank: hi, id: win });
      if (!f.feeds) out.push({ rank: hi + 1, id: lose });     // a feeder match's loser is ranked by the match it plays next
    });
    return out.sort(function (a, b) { return a.rank - b.rank; });
  }


  // ===== Pairing =====
  /**
   * players: [{id, name, sdx|null}], fixed: [[idA, idB], ...]
   * Returns {A:[{p1,p2,total}], B:[...]}: fixed pairs stay together, the rest are paired strongest with weakest,
   * all pairs are seeded by total and dealt into two groups in a snake order.
   * opts.jitter (0..0.5) adds randomness to the ordering for a "shuffle".
   */
  function autoPair(players, fixed, opts) {
    opts = opts || {};
    var jit = opts.jitter || 0, rnd = opts.random || Math.random, UN = 2.5;
    var val = function (p) { return p.sdx != null ? +p.sdx : UN; };
    var byId = {}; players.forEach(function (p) { byId[p.id] = p; });
    var used = {}, pairs = [];
    (fixed || []).forEach(function (f) {
      var a = byId[f[0]], b = byId[f[1]]; if (!a || !b) return;
      used[a.id] = used[b.id] = 1;
      pairs.push({ p1: a.name, p2: b.name, total: val(a) + val(b), fixed: true });
    });
    var rest = players.filter(function (p) { return !used[p.id]; }).map(function (p) { return { p: p, k: val(p) + (jit ? (rnd() - 0.5) * 2 * jit : 0) }; });
    rest.sort(function (a, b) { return b.k - a.k; });
    var tbc = 0;
    if (rest.length % 2) { tbc++; rest.push({ p: { name: 'TBC ' + tbc, sdx: UN }, k: UN }); rest.sort(function (a, b) { return b.k - a.k; }); }
    for (var i = 0, j = rest.length - 1; i < j; i++, j--) {
      pairs.push({ p1: rest[i].p.name, p2: rest[j].p.name, total: val(rest[i].p) + val(rest[j].p) });
    }
    pairs.sort(function (a, b) { return b.total - a.total; });
    var capA = Math.ceil(pairs.length / 2), A = [], B = [];
    pairs.forEach(function (pr, idx) {
      var toA = (idx % 4 === 0 || idx % 4 === 3);
      if (A.length >= capA) toA = false; else if (B.length >= pairs.length - capA) toA = true;
      (toA ? A : B).push(pr);
    });
    var odd = pairs.length * 2 !== players.length;
    return { A: A, B: B, tbc: tbc, pairs: pairs.length, odd: odd };
  }

  /** Away entries that are still in force: true (until cleared) or a timestamp in the future. */
  function activeAway(away, now) {
    now = now || Date.now();
    var out = {};
    Object.keys(away || {}).forEach(function (id) { var v = away[id]; if (v === true || (typeof v === 'number' && v > now)) out[id] = true; });
    return out;
  }

  /** Teams not yet played and not on court whose two sides are known and present. */
  function readyMatches(fixtures, teams, away) {
    away = away || {};
    var busy = {};
    fixtures.forEach(function (f) { if (f.status === 'playing' && !isDone(f)) sides(f, teams, fixtures).forEach(function (t) { if (t) busy[t] = 1; }); });
    return fixtures.filter(function (f) {
      if (isDone(f) || f.status === 'playing') return false;
      var s = sides(f, teams, fixtures);
      return !!(s[0] && s[1]) && !busy[s[0]] && !busy[s[1]] && !away[s[0]] && !away[s[1]];
    });
  }
  /** Matches that could be played but are held up by an away team. */
  function heldMatches(fixtures, teams, away) {
    away = away || {};
    return fixtures.filter(function (f) {
      if (isDone(f) || f.status === 'playing') return false;
      var s = sides(f, teams, fixtures);
      return !!(s[0] && s[1]) && (away[s[0]] || away[s[1]]);
    });
  }

  var api = {
    DEFAULTS: DEFAULTS, ordinal: ordinal, fmtTime: fmtTime, groupSizes: groupSizes, circleRounds: circleRounds,
    groupPairs: groupPairs, buildFixtures: buildFixtures, validScore: validScore, isDone: isDone,
    standings: standings, groupComplete: groupComplete, resolveRef: resolveRef, sides: sides, refText: refText,
    teamName: teamName, winnerOf: winnerOf, finalRanking: finalRanking, autoPair: autoPair, readyMatches: readyMatches, activeAway: activeAway, heldMatches: heldMatches
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GroupsEngine = api;
})(typeof window !== 'undefined' ? window : this);
