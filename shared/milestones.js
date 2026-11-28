// Milestone Honours: Court Time, The Climb, Partnership Wall, Rivalry, Form & Fire.
// Pure functions, computed live from counted sets, so an Honour disappears if the scores behind it are voided
// and comes back once the rule is met again. Shared by /smashdex; node-testable (tests/milestones.test.mjs).
import { HONOURS } from './honours.js';

const ok = id => typeof id === 'string' && id && !id.startsWith('new:');

// Climb names follow the SDX bands (persona names, still placeholders): index = band reached
export const CLIMB_NAMES = ['Fresh Grip', 'Wall Whisperer', 'Bandeja Apprentice', 'Lob Architect', 'Víbora Venom', 'Net Bandit', 'Por Tres Royalty'];

export const HEADINGS = [
  { h: 'court', title: 'Court Time', sub: 'Days played at Deuce & Smash', unit: 'days', tiers: [
    { id: 'court-1', name: 'Foot Fault', tag: '1', n: 1, rule: 'Your first day on court at Deuce & Smash' },
    { id: 'court-5', name: 'On the Baseline', tag: '5', n: 5, rule: '5 different days played at Deuce & Smash' },
    { id: 'court-15', name: 'Settled on Court', tag: '15', n: 15, rule: '15 different days played at Deuce & Smash' },
    { id: 'court-30', name: 'Regular at the Net', tag: '30', n: 30, rule: '30 different days played at Deuce & Smash' },
    { id: 'court-60', name: 'The Fixture', tag: '60', n: 60, rule: '60 different days played at Deuce & Smash' },
    { id: 'court-100', name: 'The Constant', tag: '100', n: 100, rule: '100 different days played at Deuce & Smash' }] },
  { h: 'climb', title: 'The Climb', sub: 'First time your SDX reaches each band. Kept even if it dips later', unit: 'SDX', tiers:
    [1, 2, 3, 4, 5, 6].map(n => ({ id: `climb-${n}`, name: CLIMB_NAMES[n], tag: String(n), n, rule: `Reach SDX ${n}` })) },
  { h: 'partner', title: 'Partnership Wall', sub: 'Who you play alongside', unit: 'partners', tiers: [
    { id: 'partner-1', name: 'First Alliance', tag: '1', n: 1, rule: 'Win your first set with a partner' },
    { id: 'partner-5', name: 'Around the Club', tag: '5', n: 5, rule: '5 different partners' },
    { id: 'partner-15', name: 'The Social Circuit', tag: '15', n: 15, rule: '15 different partners' },
    { id: 'partner-30', name: 'Everyone’s Partner', tag: '30', n: 30, rule: '30 different partners' },
    { id: 'partner-trusted', name: 'Trusted Pair', tag: '10W', n: 10, rule: '10 set wins with the same partner', special: true }] },
  { h: 'rival', title: 'Rivalry', sub: 'Who you play against', unit: 'opponents', tiers: [
    { id: 'rival-1', name: 'First Blood', tag: '1', n: 1, rule: 'Win your first set' },
    { id: 'rival-5', name: 'Known Rival', tag: '5', n: 5, rule: '5 different opponents' },
    { id: 'rival-15', name: 'The Circuit', tag: '15', n: 15, rule: '15 different opponents' },
    { id: 'rival-30', name: 'Seen It All', tag: '30', n: 30, rule: '30 different opponents' },
    { id: 'rival-60', name: 'The Gauntlet', tag: '60', n: 60, rule: '60 different opponents' },
    { id: 'rival-rematch', name: 'The Rematch', tag: '5D', n: 5, rule: 'Face the same opponent on 5 different days', special: true }] },
  { h: 'form', title: 'Form & Fire', sub: 'Set-winning streaks', unit: 'best run', tiers: [
    { id: 'form-3', name: 'On a Roll', tag: '3', n: 3, rule: '3 sets won in a row' },
    { id: 'form-5', name: 'Hot Spell', tag: '5', n: 5, rule: '5 sets won in a row' },
    { id: 'form-8', name: 'Unstoppable', tag: '8', n: 8, rule: '8 sets won in a row' },
    { id: 'form-comeback', name: 'The Comeback', tag: 'C', n: 3, rule: 'Win a set straight after losing 3 in a row', special: true }] },
];
export const TIER = Object.fromEntries(HEADINGS.flatMap(H => H.tiers.map(t => [t.id, { ...t, h: H.h, heading: H.title }])));
export const TOTAL = Object.keys(TIER).length;

// rows: counted sets in date order, as from honours.rowsFrom ({mid,i,date,at,club,A,B,a,b}).
// climb: { memberId: [{ date, r }] } chronological SDX after each counted set (manual changes left out), first entry = rating going in.
// Returns { memberId: { earned: { tierId: { date, at, mid, i, with?, n? } }, stat: { days, partners, opponents, run, bestRun, top } } }
export function compute(rows, climb = {}) {
  const P = {};
  const get = id => (P[id] ||= { earned: {}, days: new Set(), partners: new Set(), opps: new Set(), winsWith: {}, oppDays: {}, run: 0, lossRun: 0, bestRun: 0, firstWin: false, top: null });
  const give = (p, id, row, extra = {}) => { if (!p.earned[id]) p.earned[id] = { date: row.date, at: row.at, mid: row.mid, i: row.i, ...extra }; };
  for (const row of rows) {
    const won = row.a > row.b ? 'A' : row.b > row.a ? 'B' : null;
    for (const side of ['A', 'B']) {
      const mine = row[side], theirs = row[side === 'A' ? 'B' : 'A'];
      for (const id of mine) {
        if (!ok(id)) continue;
        const p = get(id), mate = mine.find(x => x !== id), win = won === side, loss = won && !win;
        // Court Time: days at the club
        if ((row.club || HONOURS.HOME) === HONOURS.HOME && !p.days.has(row.date)) {
          p.days.add(row.date);
          for (const t of HEADINGS[0].tiers) if (p.days.size === t.n) give(p, t.id, row, { n: t.n });
        }
        // Partnership Wall
        if (ok(mate) && !p.partners.has(mate)) {
          p.partners.add(mate);
          for (const n of [5, 15, 30]) if (p.partners.size === n) give(p, `partner-${n}`, row, { n, with: mate });
        }
        if (win && ok(mate)) {
          give(p, 'partner-1', row, { with: mate });
          p.winsWith[mate] = (p.winsWith[mate] || 0) + 1;
          if (p.winsWith[mate] === 10) give(p, 'partner-trusted', row, { with: mate });
        }
        // Rivalry
        for (const o of theirs) {
          if (!ok(o)) continue;
          if (!p.opps.has(o)) { p.opps.add(o); for (const n of [5, 15, 30, 60]) if (p.opps.size === n) give(p, `rival-${n}`, row, { n, with: o }); }
          const d = (p.oppDays[o] ||= new Set());
          if (!d.has(row.date)) { d.add(row.date); if (d.size === 5) give(p, 'rival-rematch', row, { with: o }); }
        }
        if (win) give(p, 'rival-1', row, { with: theirs.find(ok) || null });
        // Form & Fire
        if (win) {
          if (p.lossRun >= 3) give(p, 'form-comeback', row, { n: p.lossRun });
          p.run++; p.lossRun = 0; p.bestRun = Math.max(p.bestRun, p.run);
          for (const n of [3, 5, 8]) if (p.run === n) give(p, `form-${n}`, row, { n });
        } else if (loss) { p.run = 0; p.lossRun++; }
        else { p.run = 0; p.lossRun = 0; }
      }
    }
  }
  // The Climb
  for (const [id, hist] of Object.entries(climb)) {
    if (!hist?.length) continue;
    const p = get(id);
    for (const h of hist) {
      const b = Math.min(6, Math.floor(+h.r || 0));
      p.top = Math.max(p.top ?? 0, +h.r || 0);
      for (let n = 1; n <= b; n++) if (!p.earned[`climb-${n}`]) p.earned[`climb-${n}`] = { date: h.date, at: '', r: Math.round(+h.r * 100) / 100, n };
    }
  }
  const out = {};
  for (const [id, p] of Object.entries(P)) out[id] = { earned: p.earned, stat: { days: p.days.size, partners: p.partners.size, opponents: p.opps.size, run: p.run, bestRun: p.bestRun, top: p.top,
    bestPair: Object.entries(p.winsWith).sort((a, b) => b[1] - a[1])[0] || null,
    bestRival: Object.entries(p.oppDays).map(([o, d]) => [o, d.size]).sort((a, b) => b[1] - a[1])[0] || null } };
  return out;
}

// Progress to the next unearned tier in each heading: [{ h, tier, v, of, txt }]
export function progress(me, sdx = null) {
  const st = me?.stat || {}, got = me?.earned || {}, out = [];
  for (const H of HEADINGS) {
    const next = H.tiers.find(t => !got[t.id] && !t.special) || H.tiers.find(t => !got[t.id]);
    if (!next) { out.push({ h: H.h, tier: null }); continue; }
    let v = 0, of = next.n, txt = '';
    if (H.h === 'court') { v = st.days || 0; txt = `${v} of ${of} days`; }
    else if (H.h === 'climb') { v = Math.round((sdx ?? st.top ?? 0) * 100) / 100; txt = `SDX ${v.toFixed(2)} of ${of}.0`; }
    else if (next.id === 'partner-1' || next.id === 'rival-1') { v = 0; of = 1; txt = 'Win a set'; }
    else if (H.h === 'partner') { v = st.partners || 0; txt = `${v} of ${of} partners`; }
    else if (H.h === 'rival') { v = st.opponents || 0; txt = `${v} of ${of} opponents`; }
    else if (H.h === 'form') { v = st.bestRun || 0; txt = `best run ${v} of ${of}`; }
    out.push({ h: H.h, tier: next, v, of, txt, pct: Math.max(0, Math.min(1, of ? v / of : 0)) });
  }
  return out;
}

// Club feed: Honours earned by anyone since `since` (YYYY-MM-DD), newest first. Entries: { who (member id), tid, date, ... }. Skips the first-win tiers (too frequent to be news).
export function feed(all, since, limit = 8) {
  const list = [];
  for (const [mid, x] of Object.entries(all)) for (const [tid, e] of Object.entries(x.earned)) {
    if (tid === 'partner-1' || tid === 'rival-1' || !e.date || e.date < since) continue;
    list.push({ ...e, who: mid, tid });
  }
  return list.sort((a, b) => b.date.localeCompare(a.date) || String(b.at).localeCompare(String(a.at))).slice(0, limit);
}

// Honours `after` has that `before` didn't (for the confirm pop-up preview)
export const gained = (before, after) => Object.keys(after?.earned || {}).filter(id => !before?.earned?.[id]);
