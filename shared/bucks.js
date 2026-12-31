// Smash Bucks: monthly court-day rewards, shared by /smashdex, /admin, the Desk and the month-close job.
//
// Rules (agreed with the owners, 31 Dec 2026; scores decoupled the same day: Bucks reward showing up):
//   - A court day = a date (up to today) with an eligible Desk booking that has the member on it (or a QR
//     "I played here" for it that staff didn't dismiss). Logging a score is encouraged but not required.
//     NEED_SCORE: true (a setting) would also require a counted score that date, as first designed.
//   - Eligible booking: padel, Open Play or Group, at least 60 minutes, not cancelled / no-show / deleted.
//   - With NEED_SCORE on: a member-logged score must be submitted by midnight (IST) the day after the game; scores
//     entered by club staff count whenever they are entered.
//   - Tiers per calendar month: 4 days = 100, 8 days = 250, 12+ days = 500 Bucks (1 Buck = ₹1).
//   - Days count for every member from 1 Jan 2027; Bucks are issued at the month close only to members linked to
//     SmashDex by then. Staff don't earn. Bucks expire 90 days after issue and belong to one member.
//   - Spend: court hours (the player's own share only), beverages, balls and the D&S Bazaar.
// Settings at /bucksSettings override the defaults (e.g. NEED_SCORE: true to also require a logged score).

export const BUCKS = {
  START: '2027-01-01',
  TIERS: [[4, 100], [8, 250], [12, 500]],
  MIN_MINUTES: 60,
  SPORT: 'padel',
  TYPES: ['open_play', 'group'],
  NEED_SCORE: false,
  EXPIRY_DAYS: 90,
  SLOTS: 12,
};

export const settings = (o = {}) => ({ ...BUCKS, ...(o || {}) });

const DROP = new Set(['cancelled', 'no_show', 'deleted']);
export function eligibleBooking(b, cfg = BUCKS) {
  return !!b && !!b.date && !DROP.has(b.status) && b.sport === cfg.SPORT && cfg.TYPES.includes(b.type) && (+b.minutes || 0) >= cfg.MIN_MINUTES;
}

export function tierFor(days, cfg = BUCKS) {
  let amt = 0;
  for (const [d, a] of cfg.TIERS) if (days >= d) amt = a;
  return amt;
}
export function nextTier(days, cfg = BUCKS) {
  for (const [d, a] of cfg.TIERS) if (days < d) return { need: d - days, at: d, amount: a };
  return null;
}

// India Standard Time helpers (the club's day)
const IST = 5.5 * 3600e3;
export const istDate = ms => new Date(+ms + IST).toISOString().slice(0, 10);
// Last moment a member may log a score for `date`: midnight IST at the end of the next day
export const scoreDeadline = date => Date.parse(date + 'T00:00:00Z') - IST + 2 * 864e5;
export const monthOf = date => String(date || '').slice(0, 7);

// rows: counted score rows like honours rowsFrom() ({mid, date, at, A, B, club}); a row from a member submission has
// mid "s:<sid>:<n>" and at = submission time; staff-entered rows have any other id.
// Returns Map memberId -> Set of dates with a score that counts for Bucks.
export function scoreDays(rows, home = 'deuce-and-smash') {
  const out = new Map();
  for (const r of rows || []) {
    if ((r.club || home) !== home) continue;
    const member = String(r.mid || '').startsWith('s:');
    if (member && r.at && Date.parse(r.at) > scoreDeadline(r.date)) continue;
    for (const id of [...(r.A || []), ...(r.B || [])]) { if (!id) continue; let s = out.get(id); if (!s) out.set(id, s = new Set()); s.add(r.date); }
  }
  return out;
}

// One member's month: bookings = list of {date, ...booking}; scored = Set of dates; now = ms.
// Each day: 'stamped' (counts), 'upcoming' (booked for a later date), and only with NEED_SCORE on:
// 'pending' (no score yet, still time to log) or 'missed' (no score in time). `scored` marks days with a score.
export function memberMonth({ bookings = [], scored = new Set(), month, now = Date.now(), cfg = BUCKS }) {
  const dates = new Set(), today = istDate(now);
  for (const b of bookings) if (eligibleBooking(b, cfg) && monthOf(b.date) === month && b.date >= cfg.START) dates.add(b.date);
  const days = [...dates].sort().map(date => {
    const state = date > today ? 'upcoming' : !cfg.NEED_SCORE || scored.has(date) ? 'stamped' : now <= scoreDeadline(date) ? 'pending' : 'missed';
    return { date, state, scored: scored.has(date) };
  });
  const stamped = days.filter(d => d.state === 'stamped').length;
  return { days, stamped, pending: days.filter(d => d.state === 'pending').length, amount: tierFor(stamped, cfg), next: nextTier(stamped, cfg) };
}

// Whole club for a month (month-close job, admin): visits = {bookingId: visit} as written by the Desk
// (players = member ids); qrAdds = {date: {bookingId: {mid: {...}}}} ("I played here", not dismissed by staff).
export function monthList({ visits = {}, qrAdds = {}, rows = [], month, staff = new Set(), linked = new Set(), names = {}, cfg = BUCKS, now = Date.now() }) {
  const per = new Map();
  const add = (mid, b) => { if (!mid) return; let a = per.get(mid); if (!a) per.set(mid, a = []); a.push(b); };
  const byId = {};
  for (const [id, v] of Object.entries(visits || {})) { if (!v || monthOf(v.date) !== month) continue; byId[id] = v; for (const mid of v.players || []) add(mid, v); }
  for (const [date, m] of Object.entries(qrAdds || {})) {
    if (monthOf(date) !== month) continue;
    for (const [bid, who] of Object.entries(m || {})) for (const [mid, q] of Object.entries(who || {})) {
      if (!q || q.dismissed || !byId[bid]) continue;
      if (!(byId[bid].players || []).includes(mid)) add(mid, byId[bid]);
    }
  }
  const sd = scoreDays(rows);
  const out = [];
  for (const [mid, bookings] of per) {
    if (staff.has(mid)) continue;
    const r = memberMonth({ bookings, scored: sd.get(mid) || new Set(), month, now, cfg });
    if (!r.days.length) continue;
    out.push({ mid, name: names[mid] || mid, linked: linked.has(mid), stamped: r.stamped, bookingDays: r.days.length, amount: r.amount, issue: linked.has(mid) ? r.amount : 0 });
  }
  out.sort((a, b) => b.stamped - a.stamped || b.bookingDays - a.bookingDays || a.name.localeCompare(b.name));
  const issued = out.filter(x => x.issue);
  return { month, rows: out, total: issued.reduce((s, x) => s + x.issue, 0), members: issued.length, unclaimed: out.filter(x => x.amount && !x.linked).reduce((s, x) => s + x.amount, 0) };
}

// The booking a scan should open: prefer `bookingId`, then court, then in play / most recently ended / about to start.
export function pickBooking(list, { bookingId, court, nowMin }) {
  const L = (list || []).filter(b => b && !DROP.has(b.status));
  if (bookingId) { const b = L.find(x => x.id === bookingId); if (b) return b; }
  const score = b => {
    const s = +b.start || 0, e = s + (+b.minutes || 0);
    let t = nowMin >= s - 30 && nowMin <= e + 30 ? 0 : nowMin > e ? 1000 + (nowMin - e) : 2000 + (s - nowMin);
    if (court && (b.courts || []).includes(court)) t -= 5000; // the court's own QR wins
    return t;
  };
  return L.slice().sort((a, b) => score(a) - score(b))[0] || null;
}

// Pairings of four players (me first): the three ways to split into two teams, me always in team A.
export function pairings(ids) {
  const [m, a, b, c] = ids;
  return [[[m, a], [b, c]], [[m, b], [a, c]], [[m, c], [a, b]]];
}
