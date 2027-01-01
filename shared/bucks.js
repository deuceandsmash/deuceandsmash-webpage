// Smash Bucks: monthly rewards for court spend, shared by /smashdex, the Desk and the month-close job.
//
// Rules (agreed with the owners, 31 Dec 2026, option C):
//   - What counts: the member's court-time share of each Desk booking, any sport, any booking type except events
//     and parties. Drinks, balls, racquets and the Bazaar don't count.
//   - One player's share per booking at most: court charge / max(4 players per court, players listed). A booking with
//     only the booker listed credits them one share, not the whole court.
//   - Only what is settled counts (the share scaled by how much of their tab is paid).
//   - The card: 5 rows x 5 balls; 1 ball = ₹600 of court spend (a quarter = ₹150). Each full row (₹3,000) is a
//     level, Bronze to Diamond, and the level's % applies to the whole month's spend at that threshold (stepped,
//     agreed 1 Jan 2027): 6% of ₹3,000 = 180, 7% of ₹6,000 = 420, 8% of ₹9,000 = 720, 9% of ₹12,000 = 1,080,
//     10% of ₹15,000 = 1,500 (the cap). Spend between thresholds earns at the level reached. The card resets on the 1st.
//   - Spend counts for every member from 1 Jan 2027; Bucks are issued at the month close only to members linked to
//     SmashDex by then. Staff don't earn. Bucks expire 90 days after issue, belong to one member, have no cash
//     value, and can pay only for the member's own share of court time, racket rentals and the D&S Bazaar
//     (drinks and balls may be added after the first months' trial).
//   - Each member's spend is stored only in their own myGames copy (readable by them alone).
// Settings at /bucksSettings override the defaults.

export const BUCKS = {
  START: '2027-01-01',
  BALL: 600,            // ₹ of court spend per ball
  ROW: 5,               // balls per row
  ROWS: 5,
  PCTS: [6, 7, 8, 9, 10],                                   // % back at each level, on the threshold spend
  LEVELS: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'],
  CAP: 1500,            // Bucks a month at most
  PER_COURT: 4,         // players a court's charge is shared by
  EXCLUDE_TYPES: ['event', 'party'],
  EXPIRY_DAYS: 90,
};

export const settings = (o = {}) => ({ ...BUCKS, ...(o || {}) });
const DROP = new Set(['cancelled', 'deleted']);
const round = n => Math.round(n * 100) / 100;

// Court spend credited to one player of a Desk booking document (buildDoc shape: totals, tabs, acct, players).
export function courtCredit(doc, key, cfg = BUCKS) {
  if (!doc || DROP.has(doc.status) || cfg.EXCLUDE_TYPES.includes(doc.type)) return 0;
  const t = (doc.tabs || {})[key]; if (!t) return 0;
  const a = (doc.acct || {})[key] || {};
  const own = (+t.charge || 0) - (+a.prev || 0) - (+a.keep || 0);          // their charge on this booking only
  const share = Math.max(0, own - (+t.items || 0));                        // court part (no items)
  const nC = Math.max(1, (doc.courts || []).length);
  const fair = (+doc.totals?.court || 0) / Math.max(cfg.PER_COURT * nC, (doc.players || []).length || 1);
  const settled = own > 0 ? Math.max(0, Math.min(1, (own - Math.max(0, +t.balance || 0)) / own)) : 1;
  return Math.max(0, Math.round(Math.min(share, fair) * settled));
}

export const rowValue = (cfg = BUCKS) => cfg.BALL * cfg.ROW;
// Level n (1-based) reward: its % of its threshold spend
export const levelReward = (n, cfg = BUCKS) => n < 1 ? 0 : Math.min(cfg.CAP, Math.round(rowValue(cfg) * n * cfg.PCTS[Math.min(n, cfg.PCTS.length) - 1] / 100));
export const levelFor = (spend, cfg = BUCKS) => Math.min(cfg.ROWS, Math.floor((+spend || 0) / rowValue(cfg)));
export function tierFor(spend, cfg = BUCKS) { return levelReward(levelFor(spend, cfg), cfg); }
export function nextTier(spend, cfg = BUCKS) {
  const rv = rowValue(cfg), done = levelFor(spend, cfg);
  if (done >= cfg.ROWS || tierFor(spend, cfg) >= cfg.CAP) return null;
  const n = done + 1;
  return { need: Math.ceil(n * rv - spend), at: n * rv, amount: levelReward(n, cfg), level: n, pct: cfg.PCTS[n - 1], name: cfg.LEVELS[n - 1] };
}
// Quarters filled on the card (0 … ROWS*ROW*4)
export const quartersFor = (spend, cfg = BUCKS) => Math.min(cfg.ROWS * cfg.ROW * 4, Math.floor((+spend || 0) / (cfg.BALL / 4)));

// India Standard Time helpers (the club's day)
const IST = 5.5 * 3600e3;
export const istDate = ms => new Date(+ms + IST).toISOString().slice(0, 10);
export const monthOf = date => String(date || '').slice(0, 7);

// One member's month from their myGames copies: bookings = [{date, spend, status, type, ...}].
// days: [{date, spend, state}] where state 'counted' (spend > 0), 'unpaid' (played, nothing settled yet), 'upcoming'.
export function memberMonth({ bookings = [], month, now = Date.now(), cfg = BUCKS }) {
  const today = istDate(now), by = new Map();
  for (const b of bookings) {
    if (!b || !b.date || monthOf(b.date) !== month || b.date < cfg.START || DROP.has(b.status) || cfg.EXCLUDE_TYPES.includes(b.type)) continue;
    const d = by.get(b.date) || { date: b.date, spend: 0, bookings: 0 };
    d.spend += Math.max(0, +b.spend || 0); d.bookings++; by.set(b.date, d);
  }
  const days = [...by.values()].sort((a, b) => a.date.localeCompare(b.date)).map(d => ({ ...d, state: d.date > today ? 'upcoming' : d.spend > 0 ? 'counted' : 'unpaid' }));
  const spend = days.reduce((s, d) => s + d.spend, 0);
  return { days, spend, quarters: quartersFor(spend, cfg), level: levelFor(spend, cfg), amount: tierFor(spend, cfg), next: nextTier(spend, cfg) };
}

// Whole club for a month (month-close job): myGames = {mid: {date: {bookingId: card}}} from the club database.
export function monthList({ myGames = {}, month, staff = new Set(), linked = new Set(), names = {}, cfg = BUCKS, now = Date.now() }) {
  const out = [];
  for (const [mid, dates] of Object.entries(myGames || {})) {
    if (staff.has(mid)) continue;
    const bookings = [];
    for (const [date, m] of Object.entries(dates || {})) if (monthOf(date) === month) for (const [id, b] of Object.entries(m || {})) bookings.push({ ...b, id, date });
    const r = memberMonth({ bookings, month, now, cfg });
    if (!r.spend) continue;
    out.push({ mid, name: names[mid] || mid, linked: linked.has(mid), spend: r.spend, amount: r.amount, issue: linked.has(mid) ? r.amount : 0 });
  }
  out.sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name));
  const issued = out.filter(x => x.issue);
  return { month, rows: out, total: issued.reduce((s, x) => s + x.issue, 0), members: issued.length, unclaimed: out.filter(x => x.amount && !x.linked).reduce((s, x) => s + x.amount, 0) };
}

// The booking a scan should open: prefer `bookingId`, then court, then in play / most recently ended / about to start.
export function pickBooking(list, { bookingId, court, nowMin }) {
  const L = (list || []).filter(b => b && !DROP.has(b.status) && b.status !== 'no_show');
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
