// Finance calculations (no club data in this file: the site's code is public).
export const r2 = v => Math.round((+v || 0) * 100) / 100;
export const inclTax = (amt, rate) => r2((+amt || 0) * rate / (100 + rate));
export const exclTax = (amt, rate) => r2((+amt || 0) * rate / 100);

// Sales tax classes. Prices include GST. Every sale counts, however it was paid.
export const DEFAULT_RATES = {
  court:     { label: 'Court hours', rate: 18 },
  events:    { label: 'Events & parties (court hire)', rate: 18 },
  coaching:  { label: 'Coaching', rate: 0, basis: 'Owner’s instruction; auditor to confirm' },
  racquet:   { label: 'Racquet / paddle rental', rate: 0, basis: 'Owner’s instruction; auditor to confirm' },
  balls:     { label: 'Ball sales', rate: 5 },
  water:     { label: 'Packaged water', rate: 5 },
  beverage:  { label: 'Flavoured drinks', rate: 40 },
  other:     { label: 'Other sales', rate: 0, basis: 'Owner’s instruction; auditor to confirm' }
};
export const itemClass = (k, cat) => k === 'wb' ? 'water' : (['beverage', 'balls', 'racquet'].includes(cat) ? cat : 'other');

const OTHER_MODES = ['upi', 'card', 'bank', 'hudle', 'khelomore', 'credit'];
// Output GST of one sales line, split by how it was paid. The three parts always add up to the total.
export function taxSplit(s, rate) {
  const total = inclTax(s.amount, rate), cash = inclTax(s.cash, rate), unpaid = inclTax(s.unpaid, rate);
  return { total, cash, unpaid, other: r2(total - cash - unpaid) };
}
// Sales lines {date, cls, amount} from the Google Sheet (before cutover) and desk entries (from cutover)
export function salesLines(sheetRecs, deskEntries, cutover) {
  const out = [], add = (date, cls, amount, src) => { if (amount > 0) out.push({ date, cls, amount, src }); };
  // Share of one booking's sales settled in cash, by other modes, and not (yet) recorded as paid
  const split = (from, paid) => {
    const mine = out.slice(from), billed = mine.reduce((s, x) => s + x.amount, 0);
    let cash = 0, other = 0;
    for (const [m, v] of paid) { const k = m === 'khelo' ? 'khelomore' : m; if (k === 'cash') cash += +v || 0; else if (OTHER_MODES.includes(k)) other += +v || 0; }
    const base = Math.max(billed, cash + other) || 1;
    for (const x of mine) { x.cash = x.amount * cash / base; x.other = x.amount * other / base; x.unpaid = Math.max(0, x.amount - x.cash - x.other); }
  };
  for (const b of sheetRecs) if (b.date < cutover) {
    const from = out.length;
    for (const cls of ['court', 'events', 'racquet', 'balls', 'beverage']) add(b.date, cls === 'events' && b.category === 'coaching' ? 'coaching' : cls, b.rv[cls], 'sheet');
    split(from, Object.entries(b.paid || {}));
  }
  for (const e of deskEntries) {
    if (!e.date || e.date < cutover || e.status === 'deleted') continue;
    const t = e.totals || {}, from = out.length;
    const paid = Array.isArray(e.pays) ? e.pays.map(p => [p.method, p.amount]) : Object.entries(e.payments || {});
    if (e.status === 'no_show' || e.status === 'cancelled') { add(e.date, 'court', +e.paid || 0, 'desk'); split(from, paid); continue; }
    const court = Math.max(0, (+t.court || 0) - (+t.fillLoss || 0));
    add(e.date, e.type === 'event' || e.type === 'party' ? 'events' : 'court', court, 'desk');
    for (const i of e.itemsDetail || []) add(e.date, itemClass(i.k, i.cat), (+i.price || 0) * (+i.qty || 0), 'desk');
    split(from, paid);
  }
  return out;
}

// ── Expenses ──
export const monthAdd = (ym, n) => { const [y, m] = ym.split('-').map(Number); const t = y * 12 + m - 1 + n; return Math.floor(t / 12) + '-' + String(t % 12 + 1).padStart(2, '0'); };
const daysIn = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
// Share of a monthly agreement amount due for calendar month `period`, with yearly step-ups.
// start: rent-start date; end: last day; stepFromYear: first agreement year with a rise (3 = after two flat years)
export function agreementFactor(period, { start, end, step = 0, stepFromYear = 3 }) {
  const n = daysIn(period); let total = 0;
  const [sy, sm, sd] = start.split('-').map(Number);
  for (let d = 1; d <= n; d++) {
    const iso = period + '-' + String(d).padStart(2, '0');
    if (iso < start || (end && iso > end)) continue;
    const [y, m] = period.split('-').map(Number);
    const yearNo = y - sy - ((m < sm || (m === sm && d < sd)) ? 1 : 0) + 1;
    total += Math.pow(1 + step / 100, Math.max(0, yearNo - stepFromYear + 1));
  }
  return total / n;
}
// Standard lines for a payment month. Recurring agreements are paid the month after the period they cover.
export function standardLines(ym, templates) {
  const out = {};
  for (const [id, t] of Object.entries(templates || {})) {
    if (t.active === false) continue;
    const period = t.paidInArrears ? monthAdd(ym, -1) : ym;
    let amount = +t.amount || 0;
    if (t.start) { const f = agreementFactor(period, t); if (!f) continue; amount = Math.round(amount * f); }
    out[id] = { name: t.name, cat: t.cat || 'Other', payee: t.payee || '', pan: t.pan || '', period, amount, gstMode: t.gstMode || 'none', rate: +t.rate || 0,
      itc: 'expected', tdsRate: +t.tdsRate || 0, tds: t.tdsUntil && ym > t.tdsUntil ? 0 : Math.round(amount * (+t.tdsRate || 0) / 100), order: t.order || 50, paid: false, tdsPaid: false };
  }
  return out;
}
export function lineTax(l) {
  const stated = l.gstAmt === undefined || l.gstAmt === null || l.gstAmt === '' ? null : r2(l.gstAmt);   // GST as printed on the invoice
  const gst = l.gstMode === 'rcm' ? exclTax(l.amount, +l.rate || 0) : l.gstMode === 'incl' ? (stated ?? inclTax(l.amount, +l.rate || 0)) : 0;
  const credit = l.itc === 'blocked' ? 0 : gst;
  return { gst, rcm: l.gstMode === 'rcm' ? gst : 0, credit, confirmed: l.itc === 'confirmed' ? gst : 0, net: r2((+l.amount || 0) - (+l.tds || 0)) };
}

// Month-by-month GST position with surplus credit carried forward
// opening = credit balance on the GST portal on the day the books start (month openingYm)
export function gstMonths(sales, months, rates, from, to, openingYm, opening = 0) {
  const out = []; let carry = 0;
  for (let ym = from; ym <= to; ym = monthAdd(ym, 1)) {
    if (ym === openingYm) carry = +opening || 0;   // replaces whatever the unverified months worked out to
    const by = {}; let gross = 0, output = 0;
    for (const s of sales) if (s.date.slice(0, 7) === ym) { const c = by[s.cls] ||= { gross: 0, tax: 0 }; c.gross += s.amount; }
    for (const [k, c] of Object.entries(by)) { c.tax = inclTax(c.gross, (rates[k] || rates.other).rate); gross += c.gross; output += c.tax; }
    let credit = 0, confirmed = 0, rcm = 0, blocked = 0;
    for (const l of Object.values((months[ym] || {}).lines || {})) { const t = lineTax(l); credit += t.credit; confirmed += t.confirmed; rcm += t.rcm; if (l.itc === 'blocked') blocked += t.gst; }
    const net = output - credit - carry, payable = Math.max(0, net), carryIn = carry; carry = Math.max(0, -net);
    out.push({ ym, by, gross: r2(gross), output: r2(output), credit: r2(credit), confirmed: r2(confirmed), rcm: r2(rcm), blocked: r2(blocked), carryIn: r2(carryIn), carryOut: r2(carry), payable: r2(payable), cash: r2(payable + rcm) });
  }
  return out;
}

// Billed revenue of one synced sheet booking, split the same way the Ops dashboard does it
export function sheetRevenue(b) {
  const flags = b.flags || [], played = b.status !== 'no_show' && b.status !== 'cancelled';
  const partial = flags.some(f => f.startsWith('partial_play_discount'));
  const bl = b.billed || {}, rv = { court: 0, racquet: 0, balls: 0, beverage: 0, events: 0 };
  if (!played) { rv.court = (b.paid || {}).total || 0; return rv; }
  rv.court = bl.court || 0; rv.racquet = bl.racquet || 0; rv.balls = bl.balls || 0;
  const isEv = ['event', 'party', 'coaching'].includes(b.category);
  const rest = (bl.total || 0) - (rv.court + rv.racquet + rv.balls + (bl.event || 0));
  rv.events = (bl.event || 0) + (isEv && rest > 0 ? rest : 0);
  if (!isEv && rest > 0) rv.court += rest;
  let disc = (b.fillIn ? b.fillIn.shortfall || 0 : 0) + (partial ? b.underpaid || 0 : 0);
  for (const k of ['court', 'events', 'racquet', 'balls']) { const t = Math.min(disc, rv[k]); rv[k] -= t; disc -= t; }
  rv.beverage = b.beverage || 0;
  return rv;
}

// Standard monthly lines with no amount yet; owners add or remove them per month
export const BLANK_LINES = [
  ['Salaries', 'Salaries', 'none', 0], ['Coach payouts', 'Coaching', 'none', 0], ['Electricity', 'Utilities', 'none', 0],
  ['Water', 'Utilities', 'none', 0], ['Internet & phone', 'Utilities', 'incl', 18], ['Software & subscriptions', 'Software', 'incl', 18],
  ['Housekeeping', 'Upkeep', 'none', 0], ['Security', 'Upkeep', 'none', 0], ['Repairs & maintenance', 'Upkeep', 'incl', 18],
  ['Marketing', 'Marketing', 'incl', 18], ['Aggregator commission', 'Commission', 'incl', 18], ['Bank charges', 'Finance', 'incl', 18],
  ['Consumables', 'Consumables', 'incl', 18], ['Loan repayment (not an expense)', 'Loan', 'none', 0]
];
export const blankTemplates = () => Object.fromEntries(BLANK_LINES.map(([name, cat, gstMode, rate], i) =>
  ['std' + String(i + 1).padStart(2, '0'), { name, cat, gstMode, rate, amount: 0, order: 100 + i }]));

// Money received per day and method. Member top-ups count on the day they were paid.
export function moneyByDay(sheetRecs, deskEntries, topups, cutover, methods) {
  const out = {}, add = (date, m, v) => { const k = m === 'khelo' ? 'khelomore' : m; if (!date || !methods.includes(k) || !+v) return; const d = out[date] ||= {}; d[k] = r2((d[k] || 0) + +v); };
  for (const b of sheetRecs) if (b.date < cutover) for (const [k, v] of Object.entries(b.paid || {})) add(b.date, k, v);
  for (const e of deskEntries) {
    if (e.date < cutover || e.status === 'deleted') continue;
    if (Array.isArray(e.pays)) for (const p of e.pays) add(e.date, p.method, p.amount);
    else for (const [k, v] of Object.entries(e.payments || {})) add(e.date, k, v);
  }
  for (const t of topups) if (t.date >= cutover) add(t.date, t.method, t.amount);
  return out;
}

// GST credit expected on club setup spend. Only 'expected' lines add to the carried credit:
// 'in portal balance' is already inside the opening figure, 'not claimable' is dropped.
export const SETUP_STATUS = ['expected', 'in portal balance', 'not claimable'];
export function setupCredit(lines) {
  const t = Object.fromEntries(SETUP_STATUS.map(s => [s, 0]));
  for (const l of Object.values(lines || {})) t[l.status in t ? l.status : 'expected'] += +l.gst || 0;
  return t;
}
export function setupWarnings(date, registeredFrom = '2026-03-27') {
  const out = [];
  if (!date) return ['no invoice date'];
  if (date < registeredFrom) out.push('before GST registration');
  if (date < '2026-04-01') out.push('claim deadline was 30 Nov 2026');
  return out;
}

// One expense line per filled row of a supplier invoice
export const PURCHASE_TYPES = { balls: ['Balls', 'Balls purchase', 5], water: ['Beverages', 'Packaged water purchase', 5], drinks: ['Beverages', 'Flavoured drinks purchase', 40], other: ['Consumables', 'Other consumables', 18] };
export function purchaseLines(head, rows) {
  return rows.filter(r => +r.amount > 0 && PURCHASE_TYPES[r.type]).map(r => {
    const [cat, name] = PURCHASE_TYPES[r.type];
    return { name, cat, payee: head.supplier || '', supplierGstin: head.supplierGstin || '', invoiceNo: head.invoiceNo || '', invoiceDate: head.invoiceDate, period: head.invoiceDate.slice(0, 7),
      paidOn: head.paidOn || '', paid: !!head.paidOn, mode: head.mode || '', amount: r2(r.amount), qty: +r.qty || 0, gstMode: 'incl', rate: +r.rate || 0,
      ...(r.gst === '' || r.gst === undefined ? {} : { gstAmt: r2(r.gst) }), itc: 'expected', tds: 0, tdsPaid: false, order: 60 };
  });
}
