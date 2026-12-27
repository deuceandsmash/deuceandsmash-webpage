import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getDatabase, ref, get, update, remove, push } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import * as C from "./calc.js";

// Same Firebase project and owners as the Ops dashboard. The database rules are the real lock;
// everything here lives under expenses/ which only owners can read or write.
const app = initializeApp({
  apiKey: "AIzaSyCicHoHWs7R8ifZ7Q5FcjhTncgO0AOODeY", authDomain: "deuceandsmash-ops.firebaseapp.com",
  databaseURL: "https://deuceandsmash-ops-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "deuceandsmash-ops", appId: "1:734897702156:web:044b91164114be8cc9b529"
});
const OWNERS = ['84.ranjith@gmail.com', 'rashmi.rajamanickam@gmail.com', 'manojnr.07@gmail.com'];
const auth = getAuth(app), db = getDatabase(app);
const ROOT = 'expenses/finance';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = v => (v < -0.5 ? '−' : '') + '₹' + Math.abs(Math.round(v || 0)).toLocaleString('en-IN');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fm = ym => MON[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4);
const fd = iso => +iso.slice(8) + ' ' + MON[+iso.slice(5, 7) - 1];
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const nowYm = () => today().slice(0, 7);
const sum = (a, f) => a.reduce((s, x) => s + (+f(x) || 0), 0);
const toast = t => { $('#toast')?.remove(); const d = document.createElement('div'); d.id = 'toast'; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 3500); };

let F = {}, SALES = [], MONEY = {}, ym = nowYm(), grain = 'month';
const rates = () => Object.fromEntries(Object.entries(C.DEFAULT_RATES).map(([k, v]) => [k, { ...v, ...((F.rates || {})[k] || {}) }]));
// Switch-over date from sheet to front desk: the same setting the Ops dashboard uses
let CUT = '2027-01-01';
const cutover = () => CUT;
const templates = () => ({ ...C.blankTemplates(), ...(F.templates || {}) });
const linesOf = m => Object.entries(((F.months || {})[m] || {}).lines || {}).sort((a, b) => (a[1].order || 99) - (b[1].order || 99) || a[1].name.localeCompare(b[1].name));
const firstMonth = () => [...Object.keys(F.months || {}), ...SALES.map(s => s.date.slice(0, 7)), nowYm()].sort()[0];
const lastMonth = () => [...Object.keys(F.months || {}), ...SALES.map(s => s.date.slice(0, 7)), nowYm()].sort().pop();
const allMonths = () => { const out = []; for (let m = firstMonth(); m <= C.monthAdd(lastMonth(), 1); m = C.monthAdd(m, 1)) out.push(m); return out; };
const monthPicker = () => `<select id="ym">${allMonths().reverse().map(m => `<option value="${m}" ${m === ym ? 'selected' : ''}>${fm(m)}</option>`).join('')}</select>`;
const kpi = (l, v, f = '') => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="f">${f}</div></div>`;
const table = (head, rows, left = 1) => `<div class="tw"><table><thead><tr>${head.map((h, i) => `<th class="${i < left ? 'l' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td class="l" colspan="${head.length}">Nothing here yet.</td></tr>`}</tbody></table></div>`;
const tr = (cells, cls = '', left = 1) => `<tr class="${cls}">${cells.map((c, i) => `<td class="${i < left ? 'l' : ''}">${c}</td>`).join('')}</tr>`;
function csv(name, rows) {
  const q = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s) && isNaN(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
let CSV = null;

// ── Money received ──
const METHODS = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank transfer', hudle: 'Hudle', khelomore: 'KheloMore' };
function monthMoney(m) {
  const out = {};
  for (const [d, v] of Object.entries(MONEY)) if (d.startsWith(m)) for (const [k, a] of Object.entries(v)) out[METHODS[k]] = (out[METHODS[k]] || 0) + a;
  return out;
}

// ── Cash reconciliation ──
function cashMonth(m) {
  const c = (F.cash || {})[m] || {}, prev = (F.cash || {})[C.monthAdd(m, -1)] || {};
  const received = sum(Object.entries(MONEY).filter(([d]) => d.startsWith(m)), ([, v]) => v.cash);
  const spent = [];
  for (const mm of Object.values(F.months || {})) for (const l of Object.values(mm.lines || {})) if (l.mode === 'Cash' && l.paid && String(l.paidOn || '').startsWith(m)) spent.push(l);
  const expenses = sum(spent, l => C.lineTax(l).net);
  const opening = c.opening ?? prev.counted ?? 0;
  const expected = C.r2(opening + received - expenses - (+c.deposited || 0) - (+c.otherOut || 0));
  return { c, opening, received, expenses, expected, diff: c.counted === undefined ? null : C.r2(c.counted - expected) };
}
function viewCash() {
  const x = cashMonth(ym), days = Object.keys(MONEY).filter(d => d.startsWith(ym)).sort(), keys = Object.keys(METHODS);
  const input = (field, label, hint, type = 'number') => `<label>${label}<input ${type === 'number' ? 'type="number" min="0" step="0.01"' : ''} data-cash="${field}" value="${esc(x.c[field] ?? '')}" placeholder="${hint}"></label>`;
  CSV = () => csv(`DS-cash-${ym}.csv`, [['Date', ...keys.map(k => METHODS[k]), 'Total'], ...days.map(d => [d, ...keys.map(k => C.r2(MONEY[d][k] || 0)), C.r2(sum(keys, k => MONEY[d][k]))]), [],
    ['Opening cash', x.opening], ['Cash received', x.received], ['Expenses paid in cash', x.expenses], ['Deposited to bank', +x.c.deposited || 0], ['Other cash paid out', +x.c.otherOut || 0, x.c.note || ''], ['Expected cash in hand', x.expected], ['Counted cash', x.c.counted ?? ''], ['Difference', x.diff ?? '']]);
  return `<div class="bar">${monthPicker()}<button class="btn sm" data-act="csv">Download CSV</button></div>
    ${ym + '-01' < cutover() ? '<div class="banner">Unverified month: money received comes from the Google Sheet.</div>' : ''}
    <div class="kpis">${kpi('Cash received', inr(x.received))}${kpi('Cash paid out', inr(x.expenses + (+x.c.deposited || 0) + (+x.c.otherOut || 0)), `${inr(x.c.deposited)} of it banked`)}
      ${kpi('Expected in hand', inr(x.expected), `opening ${inr(x.opening)}`)}
      ${kpi('Difference', x.diff === null ? '—' : inr(x.diff), x.diff === null ? 'enter the counted cash' : Math.abs(x.diff) < 1 ? 'matches' : x.diff < 0 ? 'cash is short' : 'cash is over')}</div>
    <div class="card"><h3>Reconcile ${fm(ym)}</h3><div class="form">
      ${input('opening', 'Cash in hand on the 1st', 'last month’s count: ' + inr(x.opening))}${input('deposited', 'Deposited to bank', '0')}
      ${input('otherOut', 'Other cash paid out', '0')}${input('note', 'What it was / reason for difference', '', 'text')}${input('counted', 'Cash counted at month end', 'not counted yet')}</div>
      <p class="note">Expenses marked paid by Cash (${inr(x.expenses)}) are taken off automatically.</p></div>
    <div class="card"><h3>Money received by day</h3>${table(['Day', ...keys.map(k => METHODS[k]), 'Total'],
      [...days.map(d => tr([fd(d), ...keys.map(k => inr(MONEY[d][k] || 0)), inr(sum(keys, k => MONEY[d][k]))])),
        ...(days.length ? [tr(['Month', ...keys.map(k => inr(sum(days, d => MONEY[d][k]))), inr(sum(days, d => sum(keys, k => MONEY[d][k])))], 'tot')] : [])])}</div>`;
}

// ── GST ──
function viewGst() {
  const R = rates(), start = cutover().slice(0, 7), opening = (F.settings || {}).openingCredit, setupDue = C.setupCredit(F.setupItc).expected;
  const all = C.gstMonths(SALES, F.months || {}, R, firstMonth(), ym > nowYm() ? ym : nowYm(), start, (+opening || 0) + setupDue);
  const M = all.find(x => x.ym === ym) || C.gstMonths([], F.months || {}, R, ym, ym)[0];
  const inMonth = SALES.filter(s => s.date.startsWith(ym));
  const classes = Object.keys(R).filter(k => M.by[k]);
  const rateOf = s => (R[s.cls] || R.other).rate;
  const taxOf = s => C.inclTax(s.amount, rateOf(s));
  const MODE = ['GST on cash', 'GST on other modes', 'GST, not yet paid'];
  const parts = list => list.reduce((a, s) => { const t = C.taxSplit(s, rateOf(s)); return [a[0] + t.cash, a[1] + t.other, a[2] + t.unpaid]; }, [0, 0, 0]);
  const cells = list => parts(list).map(inr);
  const paidSplit = parts(inMonth);
  const key = d => { if (grain === 'day') return d; const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); return x.toISOString().slice(0, 10); };
  let breakdown;
  if (grain === 'month') {
    breakdown = table(['Month', 'Sales incl. GST', ...MODE, 'Output GST', 'Input credit', 'Reverse charge paid', 'Credit brought forward', 'Payable on sales', 'Total to government'],
      all.slice().reverse().map(x => tr([fm(x.ym), inr(x.gross), ...cells(SALES.filter(s => s.date.startsWith(x.ym))), inr(x.output), inr(x.credit), inr(x.rcm), inr(x.carryIn), inr(x.payable), inr(x.cash)])));
  } else {
    const by = {};
    const slot = k => by[k] ||= { gross: 0, tax: 0, cls: {}, credit: 0, lines: [] };
    for (const s of inMonth) { const b = slot(key(s.date)); b.lines.push(s); b.gross += s.amount; b.tax += taxOf(s); b.cls[s.cls] = (b.cls[s.cls] || 0) + taxOf(s); }
    for (const [, l] of linesOf(ym)) { const c = C.lineTax(l).credit; if (!c) continue; const d = [l.paidOn, l.invoiceDate].find(x => String(x || '').startsWith(ym)) || ym + '-01'; slot(key(d)).credit += c; }
    breakdown = table([grain === 'day' ? 'Day' : 'Week from', 'Sales incl. GST', ...classes.map(k => R[k].label + ' GST'), ...MODE, 'Output GST', 'Input credit', 'Net'],
      Object.keys(by).sort().map(k => { const b = by[k]; return tr([fd(k), inr(b.gross), ...classes.map(c => inr(b.cls[c] || 0)), ...cells(b.lines), inr(b.tax), inr(b.credit), inr(b.tax - b.credit)]); }))
      + `<p class="note">Input credit sits on the payment or invoice date, or the 1st of the month if neither falls in this month. Weeks are cut at the month's edges.</p>`;
  }
  const money = Object.entries(monthMoney(ym)).filter(([, v]) => v);
  CSV = () => csv(`DS-GST-sales-${ym}.csv`, [['Date', 'Type', 'Source', 'Amount incl GST', 'Paid in cash', 'Paid by other modes', 'Not yet paid', 'Rate %', 'Taxable value', 'CGST', 'SGST', ...MODE, 'Total GST', 'Basis for 0%'],
    ...inMonth.slice().sort((a, b) => a.date.localeCompare(b.date)).map(s => { const t = C.taxSplit(s, rateOf(s)), cash = C.r2(s.cash), unpaid = C.r2(s.unpaid); return [s.date, (R[s.cls] || R.other).label, s.src === 'sheet' ? 'Sheet (unverified)' : 'Front desk', C.r2(s.amount), cash, C.r2(C.r2(s.amount) - cash - unpaid), unpaid, rateOf(s), C.r2(s.amount - t.total), C.r2(t.total / 2), C.r2(t.total / 2), t.cash, t.other, t.unpaid, t.total, rateOf(s) ? '' : (R[s.cls] || R.other).basis || '']; })]);
  return `<div class="bar">${monthPicker()}${['day', 'week', 'month'].map(g => `<button class="btn sm ${grain === g ? 'pri' : ''}" data-grain="${g}">${g === 'day' ? 'Daily' : g === 'week' ? 'Weekly' : 'Monthly'}</button>`).join('')}<button class="btn sm" data-act="csv">Download sales CSV</button></div>
    ${ym + '-01' < cutover() ? `<div class="banner">Unverified month: sales come from the Google Sheet and may differ from the returns your auditor filed.${inMonth.some(s => s.cls === 'beverage') ? ` The sheet doesn't say which drink was sold, so all drinks are taxed at ${R.beverage.rate}%.` : ''}</div>` : ''}
    ${ym >= start && opening === undefined ? `<div class="banner">No opening credit balance entered, so ${fm(start)} starts from zero. Add the GST portal balance in <a href="#setup" style="color:inherit">Setup</a>.</div>` : ''}
    ${ym >= start && setupDue ? `<div class="banner">The credit carried from ${fm(start)} includes ${inr(setupDue)} expected on setup costs, not yet on the GST portal. Don’t rely on it to reduce a payment until your auditor confirms it.</div>` : ''}
    <div class="kpis">${kpi('Output GST', inr(M.output), `on ${inr(M.gross)} of sales · CGST ${inr(M.output / 2)} + SGST ${inr(M.output / 2)}`)}
      ${kpi('Input credit', inr(M.credit), `${inr(M.confirmed)} confirmed in GSTR-2B`)}
      ${kpi('Reverse charge to pay', inr(M.rcm), 'on rent, paid in cash, then claimed')}
      ${kpi('Total to government', inr(M.cash), `${inr(M.payable)} on sales + reverse charge${M.carryOut ? ` · ${inr(M.carryOut)} credit carried forward` : ''}`)}</div>
    <div class="kpis">${kpi('GST on cash sales', inr(paidSplit[0]))}${kpi('GST on other modes', inr(paidSplit[1]), 'UPI, card, bank, Hudle, KheloMore, member credit')}
      ${kpi('GST, not yet paid', inr(paidSplit[2]), 'billed, no payment recorded')}</div>
    <div class="card"><h3>Output GST by sale type · ${fm(ym)}</h3>${table(['Sale type', 'Rate', 'Sales incl. GST', 'Taxable value', ...MODE, 'Total GST'],
      classes.map(k => tr([R[k].label, R[k].rate + '%', inr(M.by[k].gross), inr(M.by[k].gross - M.by[k].tax), ...cells(inMonth.filter(s => s.cls === k)), inr(M.by[k].tax)])))}
      ${money.length ? `<p class="note">Money received, for reconciliation only (GST is charged on all sales, however paid): ${money.map(([k, v]) => `${esc(k)} ${inr(v)}`).join(' · ')}</p>` : ''}</div>
    ${classes.some(k => !R[k].rate) ? `<div class="card"><h3>Sales with no GST applied · ${fm(ym)}</h3>${table(['Sale type', 'Sales', 'Basis', 'GST if taxed at 18%'],
      classes.filter(k => !R[k].rate).map(k => tr([R[k].label, inr(M.by[k].gross), esc(R[k].basis || ''), inr(C.inclTax(M.by[k].gross, 18))])))}</div>` : ''}
    <div class="card"><h3>${grain === 'month' ? 'Month by month' : (grain === 'day' ? 'Daily' : 'Weekly') + ' · ' + fm(ym)}</h3>${breakdown}</div>`;
}

// ── Expenses ──
const GSTMODE = { none: 'No GST', incl: 'GST in bill', rcm: 'Reverse charge' };
function viewExpenses() {
  const L = linesOf(ym), t = L.map(([, l]) => ({ l, ...C.lineTax(l) })), spend = t.filter(x => x.l.cat !== 'Loan');
  CSV = () => csv(`DS-expenses-${ym}.csv`, [['Item', 'Category', 'Paid to', 'For month', 'Invoice date', 'Supplier GSTIN', 'Quantity', 'Bill attached', 'Amount', 'GST type', 'Rate %', 'GST', 'Credit status', 'TDS', 'Net payable', 'Paid', 'Paid on', 'TDS paid out', 'Invoice no', 'Note'],
    ...t.map(({ l, gst, net }) => [l.name, l.cat, l.payee, l.period, l.invoiceDate, l.supplierGstin, l.qty, l.billId ? 'Yes' : 'No', l.amount, GSTMODE[l.gstMode], l.rate, gst, gst ? l.itc : '', l.tds, net, l.paid ? 'Yes' : 'No', l.paidOn, l.tds ? (l.tdsPaid ? 'Yes' : 'No') : '', l.invoiceNo, l.note])]);
  const have = new Set(L.map(([id]) => id));
  const missing = Object.entries(C.standardLines(ym, templates())).filter(([id]) => !have.has(id));
  return `<div class="bar">${monthPicker()}<button class="btn sm pri" data-act="add">+ Add expense</button><button class="btn sm pri" data-act="buy">+ Purchase invoice</button>${missing.length ? `<button class="btn sm" data-act="std">Add standard lines (${missing.length})</button>` : ''}<button class="btn sm" data-act="csv">Download CSV</button></div>
    <div class="kpis">${kpi('Expenses', inr(sum(spend, x => x.l.amount)), `${spend.filter(x => x.l.amount > 0).length} lines, before reverse charge`)}
      ${kpi('Input credit', inr(sum(t, x => x.credit)), `${inr(sum(t, x => x.rcm))} of it via reverse charge`)}
      ${kpi('TDS held back', inr(sum(t, x => x.l.tds)))}
      ${kpi('Still to pay', inr(sum(t.filter(x => !x.l.paid), x => x.net)), 'net of TDS')}</div>
    <div class="card"><h3>Expenses · ${fm(ym)}</h3>${table(['Item', 'Date paid', 'Amount', 'GST', 'Credit', 'TDS', 'Net payable', 'Paid', ''],
      t.map(({ l, gst, net }, i) => { const id = L[i][0]; return tr([
        `${esc(l.name)}<small>${esc([l.cat, l.payee, l.period && l.period !== ym ? 'for ' + fm(l.period) : '', l.qty ? 'qty ' + l.qty : '', l.invoiceNo ? 'inv ' + l.invoiceNo : '', l.unverified ? 'unverified' : ''].filter(Boolean).join(' · '))}</small>`,
        `<input type="date" data-date="${id}" value="${esc(l.paidOn || '')}" aria-label="Date paid for ${esc(l.name)}">`,
        `<input type="number" min="0" step="0.01" value="${l.amount}" data-amt="${id}" aria-label="Amount for ${esc(l.name)}">`,
        gst ? `${inr(gst)}<small>${GSTMODE[l.gstMode]} ${l.rate}%</small>` : '—',
        gst ? `<select data-itc="${id}">${['expected', 'confirmed', 'blocked'].map(s => `<option ${l.itc === s ? 'selected' : ''}>${s}</option>`).join('')}</select>` : '—',
        l.tds ? inr(l.tds) : '—', inr(net),
        `<input type="checkbox" data-paid="${id}" ${l.paid ? 'checked' : ''} aria-label="Paid">`,
        `${l.billId ? `<button class="btn sm" data-bill="${esc(l.billId)}">Bill</button> ` : ''}<button class="btn sm" data-edit="${id}">Edit</button> <button class="btn sm" data-del="${id}" aria-label="Remove ${esc(l.name)}">✕</button>`]); }))}
      <p class="note">Amounts for reverse-charge lines exclude GST. For "GST in bill" lines, enter the bill total. "Confirmed" means the credit shows in GSTR-2B. ✕ removes the line from this month only.</p></div>`;
}

// ── TDS ──
function viewTds() {
  const rows = [];
  for (const m of Object.keys(F.months || {}).sort().reverse()) for (const [id, l] of linesOf(m)) if (+l.tds > 0) rows.push({ m, id, l });
  CSV = () => csv('DS-TDS.csv', [['Month paid', 'Party', 'PAN', 'Purpose', 'Total amount', 'TDS', 'Paid to party', 'Deposit due', 'TDS paid out', 'Paid out on', 'Challan ref'],
    ...rows.map(({ m, l }) => [m, l.payee, l.pan, l.name, l.amount, l.tds, C.r2(l.amount - l.tds), C.monthAdd(m, 1) + '-07', l.tdsPaid ? 'Yes' : 'No', l.tdsPaidOn, l.tdsRef])]);
  const open = rows.filter(r => !r.l.tdsPaid), late = open.filter(r => C.monthAdd(r.m, 1) + '-07' < today() && r.m <= '2029-12');
  return `<div class="bar"><button class="btn sm" data-act="csv">Download CSV</button></div>
    <div class="kpis">${kpi('TDS deducted', inr(sum(rows, r => r.l.tds)), `${rows.length} entries`)}${kpi('Confirmed paid out', inr(sum(rows.filter(r => r.l.tdsPaid), r => r.l.tds)))}
      ${kpi('Not yet confirmed', inr(sum(open, r => r.l.tds)), late.length ? `${late.length} past the 7th of the following month` : '')}</div>
    <div class="card"><h3>Every deduction</h3>${table(['Month · party', 'PAN', 'Total', 'TDS', 'Due by', 'Paid out', 'Paid out on', 'Challan ref'],
      rows.map(({ m, id, l }) => tr([`${esc(l.payee || l.name)}<small>${fm(m)} · ${esc(l.name)}</small>`, esc(l.pan), inr(l.amount), inr(l.tds), fd(C.monthAdd(m, 1) + '-07') + ' ' + C.monthAdd(m, 1).slice(0, 4),
        `<input type="checkbox" data-tdsp="${m}|${id}" ${l.tdsPaid ? 'checked' : ''} aria-label="TDS paid out">`,
        `<input type="date" data-tdsd="${m}|${id}" value="${esc(l.tdsPaidOn || '')}">`,
        `<input data-tdsr="${m}|${id}" value="${esc(l.tdsRef || '')}" size="14">`])))}
      <p class="note">Tick "Paid out" only once your auditor confirms the deposit against that PAN.</p></div>`;
}

// ── Setup ──
function setupCard() {
  const L = Object.entries(F.setupItc || {}).sort((a, b) => String(a[1].date).localeCompare(String(b[1].date))), t = C.setupCredit(F.setupItc);
  return `<div class="card"><h3>GST credit from setup costs</h3>
    <p class="note">“Expected” lines are added to the credit carried into ${fm(cutover().slice(0, 7))}. Mark a line “in portal balance” if the opening balance above already includes it. Credit on civil and construction work is often blocked, so check those with your auditor.</p>
    <p class="note">Expected <b>${inr(t.expected)}</b> · In portal balance ${inr(t['in portal balance'])} · Not claimable ${inr(t['not claimable'])}</p>
    ${table(['Item', 'Invoice date', 'Bill total', 'GST in bill', 'Status', ''], L.map(([id, l]) => tr([
      `${esc(l.item)}<small>${esc([l.supplier, l.invoiceNo].filter(Boolean).join(' · '))}</small>${C.setupWarnings(l.date).map(w => `<small class="due">${w}</small>`).join('')}`,
      l.date ? fd(l.date) + ' ' + l.date.slice(0, 4) : '—', inr(l.bill), inr(l.gst),
      `<select data-sstat="${id}">${C.SETUP_STATUS.map(s => `<option ${l.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>`,
      `<button class="btn sm" data-sdel="${id}" aria-label="Remove ${esc(l.item)}">✕</button>`])))}
    <form id="sf" class="form" style="margin-top:12px">
      <label>Item<input name="item" required></label><label>Supplier<input name="supplier"></label><label>Invoice number<input name="invoiceNo"></label>
      <label>Invoice date<input name="date" type="date"></label><label>Bill total incl. GST ₹<input name="bill" type="number" min="0" step="0.01"></label>
      <label>GST in bill ₹<input name="gst" type="number" min="0" step="0.01" required></label></form>
    <div class="bar" style="margin:10px 0 0"><button class="btn sm pri" data-act="sadd">+ Add setup credit</button><button class="btn sm" data-act="scsv">Download CSV</button></div></div>`;
}
function viewSetup() {
  const R = rates();
  return `<div class="card"><h3>GST rates on sales</h3><p class="note">All prices include GST. Changing a rate recalculates every month. A 0% rate needs the reason your auditor gave.</p>
    ${table(['Sale type', 'Rate %', 'Basis / auditor note'], Object.entries(R).map(([k, r]) => tr([r.label, `<input type="number" min="0" max="40" step="0.5" value="${r.rate}" data-rate="${k}">`, `<input data-basis="${k}" value="${esc(r.basis || '')}" size="30">`])))}</div>
    <div class="card"><h3>Front desk takes over from the sheet</h3><p class="note">Sales before <b>${fd(cutover())} ${cutover().slice(0, 4)}</b> come from the Google Sheet; from that day, from front-desk entries. This follows the Ops dashboard; change it there under Data health.</p></div>
    <div class="card"><h3>Opening GST credit balance</h3><p class="note">The input credit balance on the GST portal (electronic credit ledger) at the start of ${fm(cutover().slice(0, 7))}. Ask your auditor. Older months are unverified, so their leftover credit is not carried in.</p><input type="number" min="0" step="0.01" id="opening" aria-label="Opening GST credit balance" value="${(F.settings || {}).openingCredit ?? ''}"></div>
    ${setupCard()}
    <div class="card"><h3>Load a data file</h3><p class="note">Loads rent agreements, past payments or supplier invoices from a private .json file. Lines already here are left as they are.</p><input type="file" id="imp" accept=".json,application/json"></div>`;
}

const VIEWS = { gst: viewGst, cash: viewCash, expenses: viewExpenses, tds: viewTds, setup: viewSetup };
const tab = () => VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'gst';
function render() {
  CSV = null;
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.hash === '#' + tab()));
  $('#view').innerHTML = VIEWS[tab()]();
}

// ── Writes (saved to the database first, then shown) ──
async function write(changes) {
  try {
    await update(ref(db, ROOT), changes);
    for (const [path, v] of Object.entries(changes)) {
      const keys = path.split('/'); let o = F;
      for (const k of keys.slice(0, -1)) o = o[k] ||= {};
      if (v === null) delete o[keys.at(-1)]; else o[keys.at(-1)] = v;
    }
    render(); return true;
  } catch (e) { toast('Not saved: ' + e.message); render(); return false; }
}
const lp = (m, id, field) => `months/${m}/lines/${id}` + (field ? '/' + field : '');

function editLine(id) {
  const l = id ? F.months[ym].lines[id] : { name: '', cat: 'Misc', payee: '', amount: '', gstMode: 'none', rate: 18, tds: 0, itc: 'expected' };
  const f = (k, label, type = 'text', extra = '') => `<label>${label}<input name="${k}" type="${type}" value="${esc(l[k] ?? '')}" ${extra}></label>`;
  $('#modal').innerHTML = `<div><h3>${id ? 'Edit expense' : 'Add expense'} · ${fm(ym)}</h3><form id="ef" class="form">
    ${f('name', 'Item', 'text', 'required')}${f('cat', 'Category')}${f('payee', 'Paid to')}${f('pan', 'PAN (for TDS)')}
    ${f('amount', 'Amount ₹', 'number', 'min="0" step="0.01" required')}
    <label>GST<select name="gstMode">${Object.entries(GSTMODE).map(([k, v]) => `<option value="${k}" ${l.gstMode === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    ${f('rate', 'GST rate %', 'number', 'min="0" max="40" step="0.5"')}${f('tds', 'TDS ₹', 'number', 'min="0" step="1"')}
    ${f('invoiceNo', 'Invoice number')}${f('invoiceDate', 'Invoice date', 'date')}${f('supplierGstin', 'Supplier GSTIN')}${f('billLink', 'Bill link (Drive)', 'url')}
    ${f('paidOn', 'Paid on', 'date')}<label>Paid by<select name="mode">${['', 'Company bank', 'UPI', 'Cash'].map(v => `<option ${l.mode === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    ${f('note', 'Note')}<label>${l.billId ? 'Replace bill' : 'Attach bill'} (photo or PDF)<input id="bf" type="file" accept="image/*,application/pdf"></label></form>
    <div class="bar" style="margin:16px 0 0">${l.billLink && /^https:/i.test(l.billLink) ? `<a class="btn" href="${esc(l.billLink)}" target="_blank" rel="noopener">Open bill</a>` : ''}<button class="btn pri" id="save">Save</button><button class="btn" id="cancel">Cancel</button></div></div>`;
  $('#modal').classList.remove('hidden');
  $('#cancel').onclick = () => $('#modal').classList.add('hidden');
  $('#save').onclick = async () => {
    if (!$('#ef').reportValidity()) return;
    const v = Object.fromEntries(new FormData($('#ef')));
    for (const k of ['amount', 'rate', 'tds']) v[k] = +v[k] || 0;
    const key = id || push(ref(db, ROOT + '/months')).key;
    const line = { order: 200, paid: false, tdsPaid: false, period: ym, ...l, ...v };
    if (v.paidOn) line.paid = true;
    if (v.amount !== +l.amount || v.rate !== +l.rate || v.gstMode !== l.gstMode) delete line.gstAmt;   // printed GST no longer matches
    const file = $('#bf').files[0];
    if (file) { const billId = await saveBill(file); if (!billId) return; line.billId = billId; }
    if (await write({ [lp(ym, key)]: line })) { $('#modal').classList.add('hidden'); if (file && l.billId) dropBill(l.billId); }
  };
}

// ── Bills. Kept in the database (free plan), apart from the figures so they only download when opened ──
const BILLS = 'expenses/financeBills';
async function billData(file) {
  if (file.type === 'application/pdf') {
    if (file.size > 1.5e6) throw new Error('That PDF is over 1.5 MB. Attach a photo or a smaller PDF.');
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsDataURL(file); });
  }
  if (!file.type.startsWith('image/')) throw new Error('Attach a photo or a PDF.');
  const img = await createImageBitmap(file);
  for (const [max, q] of [[1800, .75], [1500, .65], [1200, .6], [900, .55]]) {
    const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const out = c.toDataURL('image/jpeg', q); if (out.length < 600000) return out;
  }
  throw new Error('That photo is too large to attach.');
}
async function saveBill(file) {
  try {
    const data = await billData(file), id = push(ref(db, BILLS)).key;
    await update(ref(db, BILLS + '/' + id), { name: file.name, data, at: new Date().toISOString() });
    return id;
  } catch (e) { toast('Bill not saved: ' + e.message); return null; }
}
const billUsed = id => Object.values(F.months || {}).some(m => Object.values(m.lines || {}).some(l => l.billId === id));
async function dropBill(id) { if (!billUsed(id)) try { await remove(ref(db, BILLS + '/' + id)); } catch (e) { /* left behind, harmless */ } }
async function openBill(id) {
  let b; try { b = (await get(ref(db, BILLS + '/' + id))).val(); } catch (e) { return toast('Could not open: ' + e.message); }
  if (!b || !/^data:(image\/jpeg|application\/pdf);base64,/.test(b.data)) return toast('That bill is not there.');
  const url = URL.createObjectURL(await (await fetch(b.data)).blob());
  $('#modal').innerHTML = `<div><h3>${esc(b.name)}</h3><div class="bar"><a class="btn pri" href="${url}" download="${esc(b.name.replace(/\.[^.]*$/, '') + (b.data.startsWith('data:image') ? '.jpg' : '.pdf'))}">Download</a><button class="btn" id="cancel">Close</button></div>
    ${b.data.startsWith('data:image') ? `<img src="${url}" alt="Bill" style="max-width:100%">` : '<p class="note">Download the PDF to view it.</p>'}</div>`;
  $('#modal').classList.remove('hidden');
  $('#cancel').onclick = () => { $('#modal').classList.add('hidden'); URL.revokeObjectURL(url); };
}

// ── Supplier invoice for balls and drinks ──
function purchaseForm() {
  const types = Object.entries(C.PURCHASE_TYPES);
  $('#modal').innerHTML = `<div><h3>Purchase invoice</h3><form id="pf">
    <div class="form"><label>Supplier<input name="supplier" required></label><label>Supplier GSTIN<input name="supplierGstin"></label><label>Invoice number<input name="invoiceNo" required></label>
      <label>Invoice date<input name="invoiceDate" type="date" required></label><label>Date paid<input name="paidOn" type="date"></label>
      <label>Paid by<select name="mode"><option></option><option>Company bank</option><option>UPI</option><option>Cash</option></select></label>
      <label>Invoice photo or PDF<input id="pbill" type="file" accept="image/*,application/pdf"></label></div>
    <p class="note">Fill one row for each kind of item on the invoice. Leave the rest empty.</p>
    <div class="tw"><table><thead><tr><th class="l">Item</th><th>Qty</th><th>Total incl. GST ₹</th><th>GST %</th><th>GST ₹ on invoice</th></tr></thead><tbody>${types.map(([k, [, name, rate]]) => `<tr><td class="l">${name}</td>
      <td><input type="number" min="0" step="1" name="qty_${k}" aria-label="${name} quantity"></td><td><input type="number" min="0" step="0.01" name="amount_${k}" aria-label="${name} total"></td>
      <td><input type="number" min="0" max="40" step="0.5" name="rate_${k}" value="${rate}" aria-label="${name} GST rate"></td><td><input type="number" min="0" step="0.01" name="gst_${k}" placeholder="auto" aria-label="${name} GST amount"></td></tr>`).join('')}</tbody></table></div></form>
    <div class="bar" style="margin:16px 0 0"><button class="btn pri" id="save">Save</button><button class="btn" id="cancel">Cancel</button></div></div>`;
  $('#modal').classList.remove('hidden');
  $('#cancel').onclick = () => $('#modal').classList.add('hidden');
  $('#save').onclick = async () => {
    if (!$('#pf').reportValidity()) return;
    const v = Object.fromEntries(new FormData($('#pf')));
    const lines = C.purchaseLines(v, types.map(([k]) => ({ type: k, qty: v['qty_' + k], amount: v['amount_' + k], rate: v['rate_' + k], gst: v['gst_' + k] })));
    if (!lines.length) return toast('Enter the total for at least one item.');
    const same = Object.values(F.months || {}).some(m => Object.values(m.lines || {}).some(l => l.invoiceNo === v.invoiceNo && (l.payee || '').toLowerCase() === v.supplier.toLowerCase()));
    if (same && !confirm(`Invoice ${v.invoiceNo} from ${v.supplier} is already entered. Add it again?`)) return;
    $('#save').disabled = true;
    const file = $('#pbill').files[0], billId = file ? await saveBill(file) : '';
    if (file && !billId) { $('#save').disabled = false; return; }
    const m = v.invoiceDate.slice(0, 7), ch = {};
    for (const l of lines) ch[lp(m, push(ref(db, ROOT + '/months')).key)] = billId ? { ...l, billId } : l;
    ym = m;
    if (await write(ch)) { $('#modal').classList.add('hidden'); toast(`Added to ${fm(m)}.`); } else $('#save').disabled = false;
  };
}

async function importFile(file) {
  let d; try { d = JSON.parse(await file.text()); } catch { return toast('That file could not be read.'); }
  if (d.kind !== 'ds-finance') return toast('That is not a D&S finance data file.');
  const ok = k => /^[A-Za-z0-9_-]+$/.test(k), ch = {}; let added = 0, kept = 0, dated = 0;
  for (const [id, t] of Object.entries(d.templates || {})) if (ok(id)) { if ((F.templates || {})[id]) kept++; else { ch['templates/' + id] = t; added++; } }
  for (const [m, v] of Object.entries(d.months || {})) for (const [id, l] of Object.entries(v.lines || {})) if (/^\d{4}-\d{2}$/.test(m) && ok(id)) { const old = ((F.months || {})[m]?.lines || {})[id];
    if (!old) { ch[lp(m, id)] = l; added++; }
    else if (!old.paidOn && l.paidOn) { ch[lp(m, id, 'paidOn')] = l.paidOn; ch[lp(m, id, 'paid')] = true; dated++; }   // fill a blank date only
    else kept++; }
  if (!added && !dated) return toast('Nothing new in that file.');
  if (!confirm(`Load ${added} new entries and add ${dated} missing payment dates? ${kept} already here will be left as they are.`)) return;
  if (await write(ch)) toast(`Loaded ${added} entries, dated ${dated}.`);
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'refresh') return load();
  if (b.id === 'signOut' || b.id === 'gateOut') return signOut(auth);
  if (b.dataset.grain) { grain = b.dataset.grain; return render(); }
  if (b.dataset.act === 'csv') return CSV && CSV();
  if (b.dataset.act === 'add') return editLine();
  if (b.dataset.act === 'buy') return purchaseForm();
  if (b.dataset.bill) return openBill(b.dataset.bill);
  if (b.dataset.act === 'sadd') {
    if (!$('#sf').reportValidity()) return;
    const v = Object.fromEntries(new FormData($('#sf')));
    return write({ ['setupItc/' + push(ref(db, ROOT + '/setupItc')).key]: { ...v, bill: +v.bill || 0, gst: +v.gst || 0, status: 'expected' } });
  }
  if (b.dataset.act === 'scsv') return csv('DS-setup-GST-credit.csv', [['Item', 'Supplier', 'Invoice no', 'Invoice date', 'Bill total', 'GST', 'Status', 'Check'],
    ...Object.values(F.setupItc || {}).map(l => [l.item, l.supplier, l.invoiceNo, l.date, l.bill, l.gst, l.status, C.setupWarnings(l.date).join('; ')])]);
  if (b.dataset.sdel && confirm(`Remove "${F.setupItc[b.dataset.sdel].item}"?`)) return write({ ['setupItc/' + b.dataset.sdel]: null });
  if (b.dataset.edit) return editLine(b.dataset.edit);
  if (b.dataset.del && confirm(`Remove "${F.months[ym].lines[b.dataset.del].name}" from ${fm(ym)}?`)) {
    const billId = F.months[ym].lines[b.dataset.del].billId;
    if (await write({ [lp(ym, b.dataset.del)]: null }) && billId) dropBill(billId);
    return;
  }
  if (b.dataset.act === 'std') {
    const have = new Set(linesOf(ym).map(([id]) => id)), ch = {};
    for (const [id, l] of Object.entries(C.standardLines(ym, templates()))) if (!have.has(id)) ch[lp(ym, id)] = l;
    return write(ch);
  }
});
document.addEventListener('change', e => {
  const t = e.target, d = t.dataset;
  if (t.id === 'ym') { ym = t.value; return render(); }
  if (t.id === 'imp') return t.files[0] && importFile(t.files[0]);
  if (t.id === 'opening') return write({ 'settings/openingCredit': t.value === '' ? null : Math.max(0, +t.value || 0) });
  if (d.sstat) return write({ [`setupItc/${d.sstat}/status`]: t.value });
  if (d.cash) return write({ [`cash/${ym}/${d.cash}`]: t.value === '' ? null : d.cash === 'note' ? t.value.trim() : Math.max(0, +t.value || 0) });
  if (d.amt) { const l = F.months[ym].lines[d.amt], amount = Math.max(0, +t.value || 0); return write({ [lp(ym, d.amt, 'amount')]: amount, [lp(ym, d.amt, 'gstAmt')]: null, ...(l.tdsRate && (l.tds > 0 || !l.amount) ? { [lp(ym, d.amt, 'tds')]: Math.round(amount * l.tdsRate / 100) } : {}) }); }
  if (d.date) return write({ [lp(ym, d.date, 'paidOn')]: t.value, ...(t.value ? { [lp(ym, d.date, 'paid')]: true } : {}) });
  if (d.itc) return write({ [lp(ym, d.itc, 'itc')]: t.value });
  if (d.paid) return write({ [lp(ym, d.paid, 'paid')]: t.checked, [lp(ym, d.paid, 'paidOn')]: t.checked ? (F.months[ym].lines[d.paid].paidOn || today()) : '' });
  for (const [k, field] of [['tdsp', 'tdsPaid'], ['tdsd', 'tdsPaidOn'], ['tdsr', 'tdsRef']]) if (d[k]) { const [m, id] = d[k].split('|'); return write({ [lp(m, id, field)]: k === 'tdsp' ? t.checked : t.value }); }
  if (d.rate || d.basis) {
    const k = d.rate || d.basis, cur = rates()[k];
    const rate = d.rate ? +t.value : cur.rate, basis = d.basis ? t.value.trim() : (cur.basis || '');
    if (rate === 0 && !basis) { toast('Type the auditor’s reason first, then set 0%.'); if (d.rate) return render(); }
    return write({ ['rates/' + k]: { rate, basis } });
  }
});
addEventListener('hashchange', () => { if (!$('#app').classList.contains('hidden')) render(); });

async function load() {
  try {
    const fin = (await get(ref(db, ROOT))).val() || {}; F = fin;
    const [bs, es, ax] = await Promise.all([get(ref(db, 'sheetBookings')), get(ref(db, 'entries')), get(ref(db, 'accountTx'))]);
    const cut = ((await get(ref(db, 'config/dataSource'))).val() || {}).cutover;
    CUT = /^\d{4}-\d{2}-\d{2}$/.test(cut || '') ? cut : '2027-01-01';
    const sheet = Object.values(bs.val() || {}).filter(b => b && b.date).map(b => ({ date: b.date, category: b.category, rv: C.sheetRevenue(b), paid: b.paid || {} }));
    const desk = Object.values(es.val() || {}).filter(Boolean);
    SALES = C.salesLines(sheet, desk.filter(x => x.date <= today()), cutover());   // future bookings aren't sales yet
    const topups = Object.values(ax.val() || {}).flatMap(tx => Object.values(tx || {})).filter(t => t.kind === 'topup');
    MONEY = C.moneyByDay(sheet, desk, topups, cutover(), Object.keys(METHODS));
    $('#gate').classList.add('hidden'); $('#app').classList.remove('hidden'); render();
  } catch (e) {
    showGate(/permission/i.test(e.message) ? 'The database refused access for this account.' : 'Could not load: ' + e.message, '<button class="btn" id="gateOut">Sign out</button>');
  }
}
function showGate(msg, html) { $('#gate').classList.remove('hidden'); $('#app').classList.add('hidden'); $('#modal').classList.add('hidden'); $('#gateMsg').textContent = msg; $('#gateBody').innerHTML = html; }
onAuthStateChanged(auth, user => {
  if (!user) {
    F = {}; SALES = []; MONEY = {}; $('#view').innerHTML = '';
    showGate('Finance — owners only', '<button class="btn pri" id="signIn">Sign in with Google</button>');
    const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' });
    $('#signIn').onclick = () => signInWithPopup(auth, provider).catch(err => {
      if (err.code === 'auth/popup-blocked') return signInWithRedirect(auth, provider);
      $('#gateMsg').textContent = 'Sign-in failed: ' + (err.message || err.code);
    });
    return;
  }
  const email = (user.email || '').toLowerCase();
  if (!OWNERS.includes(email)) return showGate(`${email} doesn't have access to Finance.`, '<button class="btn" id="gateOut">Sign out</button>');
  showGate('Loading…', ''); load();
});
