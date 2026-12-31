import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { makeHandler } = require('../api/link.js');
const { normEmail, emailKey } = require('../shared/emailkey.js');

// ---- tiny in-memory Realtime Database
const mkDb = seed => {
  const root = JSON.parse(JSON.stringify(seed || {}));
  const seg = p => String(p).split('/').filter(Boolean);
  const getAt = p => seg(p).reduce((a, k) => (a == null ? undefined : a[k]), root);
  const setAt = (p, v) => { const s = seg(p); let a = root; s.slice(0, -1).forEach(k => { if (a[k] == null || typeof a[k] !== 'object') a[k] = {}; a = a[k]; }); const l = s[s.length - 1]; if (v == null) delete a[l]; else a[l] = JSON.parse(JSON.stringify(v)); };
  const ref = (p = '') => ({
    get: async () => { const v = getAt(p); return { val: () => (v === undefined ? null : JSON.parse(JSON.stringify(v))), exists: () => v != null }; },
    set: async v => setAt(p, v), remove: async () => setAt(p, null),
    update: async o => Object.keys(o).forEach(k => setAt((p ? p + '/' : '') + k, o[k])),
  });
  return { ref, root, at: getAt };
};
const run = async (h, body) => { let code = 0, out; await h({ method: 'POST', body }, { setHeader() {}, status(c) { code = c; return { json(o) { out = o; } }; } }); return { code, ...out }; };
const mk = (seed, tok = {}) => {
  const db = mkDb(seed), mails = []; let t = 1_000_000;
  const h = makeHandler({ getDb: () => db, verifyToken: async id => { if (id === 'bad') throw new Error('x'); return { uid: id, email: 'a@x.com', email_verified: false, ...(tok[id] || {}) }; }, sendMail: async (to, code) => mails.push({ to, code }), now: () => (t += 1000) });
  return { db, mails, h, tick: ms => { t += ms; } };
};
const form = { name: 'Nabil Deo', dexNo: null, playTimes: [], playWays: [] };
const send = (h, uid, email, phone) => run(h, { action: 'send', idToken: uid, email, phone, req: form });

// normalisation: one mailbox, one key
assert.equal(normEmail(' A.B+club@GoogleMail.com '), 'ab@gmail.com');
assert.equal(emailKey('a.b@x.com'), 'a,b@x,com');
assert.equal(normEmail('nope'), '');

const base = () => ({ members: {
  nabil: { name: 'Nabil Deo', phone: '+91 98765 43210' },
  kunal: { name: 'Kunal', phone: '99999 00001', email: 'kunal@x.com' },
  priya: { name: 'Priya', phone: '88888 00002' }, priya2: { name: 'Priya Two', phone: '88888-00002' },
  taken: { name: 'Taken', phone: '77777 00003', smashdexUid: 'someoneelse' },
} });

// 1. mobile matches, no email on record -> code by email -> linked, email saved
{ const t = mk(base()); const s = await send(t.h, 'u1', 'nabil.d@gmail.com', '98765 43210');
  assert.equal(s.codeSent, true); assert.equal(t.mails.length, 1); assert.equal(t.mails[0].to, 'nabil.d@gmail.com');
  const bad = await run(t.h, { action: 'verify', idToken: 'u1', code: '000000' }); assert.equal(bad.code, 400); assert.match(bad.message, /4 tries left/);
  const v = await run(t.h, { action: 'verify', idToken: 'u1', code: t.mails[0].code });
  assert.deepEqual([v.linked, v.how], [true, 'phone']);
  assert.equal(t.db.at('links/u1'), 'nabil'); assert.equal(t.db.at('members/nabil/smashdexUid'), 'u1');
  assert.equal(t.db.at('members/nabil/email'), 'nabil.d@gmail.com'); assert.equal(t.db.at(`emailIndex/${emailKey('nabil.d@gmail.com')}`), 'nabil');
  assert.equal(Object.keys(t.db.at('autoLinks')).length, 1); assert.equal(t.db.at('linkCodes/u1'), undefined);
  // code is single use, and a linked login just reports linked
  assert.equal((await run(t.h, { action: 'verify', idToken: 'u1', code: t.mails[0].code })).linked, true); }

// 2. email already on the record -> linked even if the mobile is different
{ const t = mk(base()); await send(t.h, 'u2', 'Kunal@X.com', '11111 22222');
  const v = await run(t.h, { action: 'verify', idToken: 'u2', code: t.mails[0].code }); assert.deepEqual([v.linked, v.how], [true, 'email']); assert.equal(t.db.at('links/u2'), 'kunal'); }

// 3. Google already verified the address: no code, linked at once
{ const t = mk(base(), { g: { email: 'nabil.d@gmail.com', email_verified: true } }); const s = await send(t.h, 'g', 'nabil.d@gmail.com', '98765 43210');
  assert.equal(s.linked, true); assert.equal(t.mails.length, 0); }

// 4. falls back to staff: wrong/other number, record has a different email, shared mobile, already-linked profile
for (const [label, email, phone, uid] of [['no match', 'z@x.com', '55555 55555', 'q1'], ['different email on record', 'other@x.com', '99999 00001', 'q2'], ['mobile on two profiles', 'p@x.com', '88888 00002', 'q3'], ['profile taken', 't@x.com', '77777 00003', 'q4']]) {
  const t = mk(base()); await send(t.h, uid, email, phone); const v = await run(t.h, { action: 'verify', idToken: uid, code: t.mails[0].code });
  assert.equal(v.queued, true, label); assert.equal(t.db.at('links/' + uid), undefined, label);
  const r = t.db.at('linkRequests/' + uid); assert.equal(r.emailVerified, true, label); assert.ok(r.autoNote, label); assert.equal(r.name, 'Nabil Deo'); }

// 5. one email, one profile: the same mailbox (even as a gmail dot variant) can't link a second profile
{ const t = mk(base()); await send(t.h, 'a1', 'n.d@gmail.com', '98765 43210'); await run(t.h, { action: 'verify', idToken: 'a1', code: t.mails[0].code });
  await send(t.h, 'a2', 'nd@gmail.com', '88888 00002'); // priya shares a mobile; use kunal's mobile instead
  const t2 = mk({ members: { ...base().members, solo: { name: 'Solo', phone: '66666 00004' } }, emailIndex: { [emailKey('nd@gmail.com')]: 'nabil' } });
  await send(t2.h, 'a3', 'n.d@gmail.com', '66666 00004'); const v = await run(t2.h, { action: 'verify', idToken: 'a3', code: t2.mails[0].code });
  assert.equal(v.queued, true); assert.match(t2.db.at('linkRequests/a3').autoNote, /already linked to another profile/); }

// 6. unlinked-and-blocked logins always go to staff
{ const t = mk({ ...base(), linkBlocks: { uid_b1: true } }); await send(t.h, 'b1', 'x@x.com', '98765 43210'); const v = await run(t.h, { action: 'verify', idToken: 'b1', code: t.mails[0].code }); assert.equal(v.queued, true); assert.equal(t.db.at('linkRequests/b1').autoNote, 'blocked');
  const t2 = mk({ ...base(), linkBlocks: { [`email_${emailKey('evil@x.com')}`]: true } }); await send(t2.h, 'b2', 'EVIL@x.com', '98765 43210'); assert.equal((await run(t2.h, { action: 'verify', idToken: 'b2', code: t2.mails[0].code })).queued, true); }

// 7. five wrong codes lock it, even the right code then fails; expiry works; rate limit works
{ const t = mk(base()); await send(t.h, 'l1', 'a@x.com', '98765 43210'); const good = t.mails[0].code;
  for (let i = 0; i < 5; i++) assert.equal((await run(t.h, { action: 'verify', idToken: 'l1', code: '111111' === good ? '222222' : '111111' })).code, 400);
  const locked = await run(t.h, { action: 'verify', idToken: 'l1', code: good }); assert.equal(locked.code, 429); assert.equal(t.db.at('links/l1'), undefined);
  const t2 = mk(base()); await send(t2.h, 'l2', 'a@x.com', '98765 43210'); t2.tick(11 * 60 * 1000); assert.equal((await run(t2.h, { action: 'verify', idToken: 'l2', code: t2.mails[0].code })).error, 'expired');
  const t3 = mk(base()); for (let i = 0; i < 3; i++) assert.equal((await send(t3.h, 'r' + i, 'same@x.com', '98765 43210')).codeSent, true);
  assert.equal((await send(t3.h, 'r9', 'same@x.com', '98765 43210')).code, 429); // email bombing someone else's inbox stops at 3 an hour
  const t4 = mk(base()); for (let i = 0; i < 5; i++) assert.equal((await send(t4.h, 'one', `e${i}@x.com`, '98765 43210')).codeSent, true);
  assert.equal((await send(t4.h, 'one', 'e9@x.com', '98765 43210')).code, 429); }

// 8. bad input and bad sign-in
{ const t = mk(base()); assert.equal((await send(t.h, 'v1', 'not-an-email', '98765 43210')).error, 'email'); assert.equal((await send(t.h, 'v1', 'a@x.com', '123')).error, 'phone');
  assert.equal((await run(t.h, { action: 'send', idToken: 'bad', email: 'a@x.com', phone: '98765 43210', req: form })).code, 401);
  let c405 = 0; await t.h({ method: 'GET' }, { setHeader() {}, status(c) { c405 = c; return { json() {} }; } }); assert.equal(c405, 405); }
console.log('link tests ok');
