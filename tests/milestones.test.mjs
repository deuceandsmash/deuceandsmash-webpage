import assert from 'node:assert/strict';
import * as M from '../shared/milestones.js';
const row = (d, A, B, a, b, club = 'deuce-and-smash', k = 0) => ({ mid: d + k, i: 0, date: d, at: d + k, club, A, B, a, b });
const day = n => `2026-11-${String(n).padStart(2, '0')}`;
const rows = [];
// me: 'x' plays 16 days; first 3 losses then wins (comeback), partners rotate among p1..p6, opponents o1..o20
for (let d = 1; d <= 16; d++) rows.push(row(day(d), ['x', 'p' + ((d % 6) + 1)], ['o' + d, 'o' + (d + 1)], d <= 3 ? 2 : 6, d <= 3 ? 6 : 3));
rows.push(row(day(20), ['x', 'p1'], ['o1', 'o2'], 6, 4, 'other-club'));
const all = M.compute(rows, { x: [{ date: day(1), r: 1.8 }, { date: day(9), r: 2.3 }, { date: day(12), r: 1.9 }] });
const e = all.x.earned;
assert.ok(e['court-1'] && e['court-5'] && e['court-15'] && !e['court-30']);
assert.equal(e['court-15'].date, day(15));
assert.equal(all.x.stat.days, 16, 'other-club day does not count for Court Time');
assert.ok(e['form-comeback'] && e['form-3'] && e['form-5'] && e['form-8']);
assert.equal(e['form-comeback'].date, day(4));
assert.ok(e['partner-5'] && !e['partner-15']);
assert.ok(e['rival-15'] && !e['rival-30']);
assert.ok(e['climb-1'] && e['climb-2'] && !e['climb-3'], 'climb kept after dip');
assert.equal(e['climb-2'].date, day(9));
assert.ok(e['rival-rematch'] === undefined);
assert.ok(e['partner-1'] && e['rival-1'] && e['rival-1'].date === day(4));
// voided: drop the rows -> honours disappear
const less = M.compute(rows.slice(0, 4), {});
assert.ok(!less.x.earned['court-5'] && !less.x.earned['form-3']);
// rematch: same opponent on 5 days
const rr = []; for (let d = 1; d <= 5; d++) rr.push(row(day(d), ['y', 'z'], ['q', 'w'], 6, 2));
assert.ok(M.compute(rr).y.earned['rival-rematch']);
const pg = M.progress(all.x, 2.3); assert.equal(pg.find(p => p.h === 'court').tier.id, 'court-30'); assert.equal(pg.find(p => p.h === 'climb').tier.id, 'climb-3');
assert.equal(M.feed(all, day(15)).every(f => f.date >= day(15) && typeof f.who === 'string' && !f.who.includes('2026')), true);
assert.deepEqual(M.gained(less.x, all.x).includes('court-15'), true);
assert.equal(M.TOTAL, 27);
console.log('milestones: all tests passed');
