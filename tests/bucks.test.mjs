import assert from 'node:assert/strict';
import { BUCKS, settings, eligibleBooking, tierFor, nextTier, scoreDays, memberMonth, monthList, pickBooking, pairings, scoreDeadline, istDate } from '../shared/bucks.js';

let n = 0; const t = (name, fn) => { fn(); n++; };

t('tiers', () => {
  assert.equal(tierFor(3), 0); assert.equal(tierFor(4), 100); assert.equal(tierFor(7), 100);
  assert.equal(tierFor(8), 250); assert.equal(tierFor(12), 500); assert.equal(tierFor(20), 500);
  assert.deepEqual(nextTier(3), { need: 1, at: 4, amount: 100 });
  assert.equal(nextTier(12), null);
});

t('eligible bookings', () => {
  const b = { date: '2027-01-03', sport: 'padel', type: 'group', minutes: 60, status: 'booked' };
  assert.ok(eligibleBooking(b));
  assert.ok(!eligibleBooking({ ...b, minutes: 30 }));
  assert.ok(!eligibleBooking({ ...b, sport: 'pickle' }));
  assert.ok(!eligibleBooking({ ...b, type: 'event' }));
  assert.ok(!eligibleBooking({ ...b, status: 'cancelled' }));
  assert.ok(eligibleBooking({ ...b, type: 'open_play', minutes: 90, status: 'closed' }));
});

t('score deadline is midnight IST the next day', () => {
  const d = scoreDeadline('2027-01-05');
  assert.equal(istDate(d - 1), '2027-01-06');
  assert.equal(istDate(d), '2027-01-07');
});

t('score days: late member scores do not count, staff scores do', () => {
  const rows = [
    { mid: 's:abc:0', date: '2027-01-05', at: '2027-01-06T10:00:00.000Z', A: ['m1', 'm2'], B: ['m3', 'm4'] },
    { mid: 's:late:0', date: '2027-01-02', at: '2027-01-08T10:00:00.000Z', A: ['m1', 'm2'], B: ['m3', 'm4'] },
    { mid: 'staff1', date: '2027-01-03', at: '2027-01-20T10:00:00.000Z', A: ['m1', 'm5'], B: ['m6', 'm7'] },
    { mid: 's:x:0', date: '2027-01-04', at: '2027-01-04T10:00:00.000Z', club: 'other', A: ['m1', 'm2'], B: ['m3', 'm4'] },
  ];
  const sd = scoreDays(rows);
  assert.deepEqual([...sd.get('m1')].sort(), ['2027-01-03', '2027-01-05']);
  assert.ok(!sd.get('m2').has('2027-01-02'));
});

t('member month (default): every booking day up to today stamps; later days are upcoming', () => {
  const bk = d => ({ date: d, sport: 'padel', type: 'group', minutes: 60, status: 'booked' });
  const r = memberMonth({ bookings: [bk('2027-01-02'), bk('2027-01-02'), bk('2027-01-04'), bk('2027-01-09'), bk('2027-01-10'), bk('2027-01-12'), bk('2026-12-31')], scored: new Set(['2027-01-02']), month: '2027-01', now: Date.parse('2027-01-10T12:00:00Z') });
  assert.equal(BUCKS.NEED_SCORE, false);
  assert.deepEqual(r.days.map(d => d.state), ['stamped', 'stamped', 'stamped', 'stamped', 'upcoming']);
  assert.equal(r.stamped, 4); assert.equal(r.amount, 100);
  assert.equal(r.days[0].scored, true); assert.equal(r.days[1].scored, false);
});

t('member month with NEED_SCORE on: stamped, pending, missed; before START ignored', () => {
  const bk = d => ({ date: d, sport: 'padel', type: 'group', minutes: 60, status: 'booked' });
  const r = memberMonth({ bookings: [bk('2027-01-02'), bk('2027-01-02'), bk('2027-01-04'), bk('2027-01-09'), bk('2026-12-31')], scored: new Set(['2027-01-02']), month: '2027-01', now: Date.parse('2027-01-10T12:00:00Z'), cfg: settings({ NEED_SCORE: true }) });
  assert.equal(r.days.length, 3);
  assert.deepEqual(r.days.map(d => d.state), ['stamped', 'missed', 'pending']);
  assert.equal(r.stamped, 1); assert.equal(r.amount, 0);
  const all = memberMonth({ bookings: [bk('2027-01-02'), bk('2027-01-04'), bk('2027-01-09'), bk('2027-01-11')], month: '2027-01', now: Date.parse('2027-01-20T12:00:00Z'), cfg: settings({ NEED_SCORE: false }) });
  assert.equal(all.amount, 100);
});

t('month list: staff out, unlinked counted but not issued, QR adds count', () => {
  const v = (id, date, players) => [id, { date, sport: 'padel', type: 'open_play', minutes: 90, status: 'closed', players }];
  const visits = Object.fromEntries([v('b1', '2027-01-02', ['a', 'b', 's']), v('b2', '2027-01-03', ['a', 'b']), v('b3', '2027-01-04', ['a']), v('b4', '2027-01-05', ['a', 'b'])]);
  const rows = ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05'].map((d, i) => ({ mid: 'st' + i, date: d, A: ['a', 'b'], B: ['s', 'x'] }));
  const qrAdds = { '2027-01-04': { b3: { b: { at: 1 } } } };
  const L = monthList({ visits, qrAdds, rows: [], month: '2027-01', staff: new Set(['s']), linked: new Set(['a']), now: Date.parse('2027-02-02T00:00:00Z') });
  const a = L.rows.find(x => x.mid === 'a'), b = L.rows.find(x => x.mid === 'b');
  assert.equal(a.stamped, 4); assert.equal(a.issue, 100);
  assert.equal(b.stamped, 4); assert.equal(b.issue, 0); assert.equal(b.amount, 100);
  assert.ok(!L.rows.find(x => x.mid === 's'));
  assert.equal(L.total, 100); assert.equal(L.unclaimed, 100);
});

t('pick booking', () => {
  const L = [{ id: 'm', start: 420, minutes: 60, courts: ['P1'] }, { id: 'e', start: 1140, minutes: 90, courts: ['P2'] }, { id: 'n', start: 1080, minutes: 60, courts: ['P1'] }];
  assert.equal(pickBooking(L, { nowMin: 1200 }).id, 'e');
  assert.equal(pickBooking(L, { nowMin: 1300 }).id, 'e');
  assert.equal(pickBooking(L, { nowMin: 1200, court: 'P1' }).id, 'n');
  assert.equal(pickBooking(L, { nowMin: 1200, bookingId: 'm' }).id, 'm');
});

t('pairings keep me in team A', () => {
  const p = pairings(['me', 'a', 'b', 'c']);
  assert.equal(p.length, 3); p.forEach(([A]) => assert.equal(A[0], 'me'));
});

console.log(`bucks: ${n} tests passed`);
