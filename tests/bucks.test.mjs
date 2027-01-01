import assert from 'node:assert/strict';
import { BUCKS, settings, courtCredit, tierFor, nextTier, quartersFor, memberMonth, monthList, pickBooking, pairings } from '../shared/bucks.js';
let n = 0; const t = (name, f) => { f(); n++; };

const doc = (over = {}) => ({ id: 'b1', date: '2027-01-05', type: 'group', status: 'played', courts: ['P1'], totals: { court: 2400 },
  players: [{ key: 'a', id: 'A' }, { key: 'b', id: 'B' }, { key: 'c', id: 'C' }, { key: 'd', id: 'D' }],
  tabs: { a: { charge: 800, items: 200, balance: 0 }, b: { charge: 600, items: 0, balance: 0 }, c: { charge: 600, items: 0, balance: 300 }, d: { charge: 600, items: 0, balance: 600 } }, ...over });

t('court credit: own court share, no items, scaled by what is paid', () => {
  const d = doc();
  assert.equal(courtCredit(d, 'a'), 600);
  assert.equal(courtCredit(d, 'b'), 600);
  assert.equal(courtCredit(d, 'c'), 300);
  assert.equal(courtCredit(d, 'd'), 0);
});
t('court credit: one share at most when only the booker is listed', () => {
  const d = doc({ players: [{ key: 'a', id: 'A' }], tabs: { a: { charge: 2400, items: 0, balance: 0 } } });
  assert.equal(courtCredit(d, 'a'), 600);
});
t('court credit: two courts share by 8; five players on one court share by 5', () => {
  assert.equal(courtCredit(doc({ courts: ['P1', 'P2'], totals: { court: 4800 }, players: [{ key: 'a', id: 'A' }], tabs: { a: { charge: 4800, items: 0, balance: 0 } } }), 'a'), 600);
  const five = doc({ players: 'abcde'.split('').map(k => ({ key: k, id: k })), tabs: Object.fromEntries('abcde'.split('').map(k => [k, { charge: 480, items: 0, balance: 0 }])) });
  assert.equal(courtCredit(five, 'e'), 480);
});
t('court credit: events, parties, cancelled and deleted earn nothing; earlier dues and kept credit are not spend', () => {
  for (const o of [{ type: 'event' }, { type: 'party' }, { status: 'cancelled' }, { status: 'deleted' }]) assert.equal(courtCredit(doc(o), 'b'), 0);
  assert.equal(courtCredit(doc({ acct: { b: { prev: 500, keep: 100 } }, tabs: { ...doc().tabs, b: { charge: 1200, items: 0, balance: 0 } } }), 'b'), 600);
});
t('levels: stepped 6-10% of the threshold spend, Bronze to Diamond, capped at 1,500', () => {
  assert.equal(BUCKS.BALL, 600);
  assert.deepEqual([0, 2999, 3000, 6299, 9000, 10500, 12000, 15000, 40000].map(s => tierFor(s)), [0, 0, 180, 420, 720, 720, 1080, 1500, 1500]);
  assert.deepEqual(nextTier(10500), { need: 1500, at: 12000, amount: 1080, level: 4, pct: 9, name: 'Platinum' });
  assert.equal(nextTier(15000), null);
  assert.equal(quartersFor(6300), 42); assert.equal(quartersFor(99999), 100);
  assert.equal(tierFor(6000, settings({ PCTS: [10, 10, 10, 10, 10] })), 600);
});
t('member month: sums spend by day; unpaid and upcoming days; before START, events and other months ignored', () => {
  const r = memberMonth({ month: '2027-01', now: Date.parse('2027-01-10T12:00:00Z'), bookings: [
    { date: '2027-01-02', spend: 600 }, { date: '2027-01-02', spend: 450 }, { date: '2027-01-04', spend: 0, status: 'played' },
    { date: '2027-01-06', spend: 600, type: 'event' }, { date: '2027-01-08', spend: 300, status: 'cancelled' },
    { date: '2027-01-12', spend: 0 }, { date: '2026-12-31', spend: 600 }, { date: '2027-02-01', spend: 600 }] });
  assert.deepEqual(r.days.map(d => [d.date, d.spend, d.state]), [['2027-01-02', 1050, 'counted'], ['2027-01-04', 0, 'unpaid'], ['2027-01-12', 0, 'upcoming']]);
  assert.equal(r.spend, 1050); assert.equal(r.quarters, 7); assert.equal(r.amount, 0); assert.equal(r.next.need, 1950);
});
t('month list: staff excluded, only linked members are issued, unclaimed totalled', () => {
  const g = (sp) => ({ '2027-01-03': { x: { spend: sp } } });
  const L = monthList({ month: '2027-01', staff: new Set(['s']), linked: new Set(['a']), now: Date.parse('2027-02-02T00:00:00Z'),
    myGames: { a: g(6300), b: g(3100), s: g(9000), c: g(100) } });
  assert.deepEqual(L.rows.map(r => [r.mid, r.amount, r.issue]), [['a', 420, 420], ['b', 180, 0], ['c', 0, 0]]);
  assert.equal(L.total, 420); assert.equal(L.members, 1); assert.equal(L.unclaimed, 180);
});
t('pick booking: court QR wins, then in play', () => {
  const L = [{ id: 'x', start: 600, minutes: 90, courts: ['P2'] }, { id: 'y', start: 1020, minutes: 90, courts: ['P1'] }, { id: 'z', start: 1020, minutes: 90, courts: ['P2'], status: 'no_show' }];
  assert.equal(pickBooking(L, { court: 'P2', nowMin: 1050 }).id, 'x');
  assert.equal(pickBooking(L, { nowMin: 1050 }).id, 'y');
  assert.equal(pickBooking(L, { bookingId: 'x', nowMin: 1050 }).id, 'x');
});
t('pairings: three splits, me in A', () => { assert.deepEqual(pairings(['m', 'a', 'b', 'c']).map(p => p[0]), [['m', 'a'], ['m', 'b'], ['m', 'c']]); });
console.log(`bucks: ${n} tests passed`);
