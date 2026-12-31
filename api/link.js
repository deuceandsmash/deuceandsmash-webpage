// SmashDex self-service sign-in link (Vercel serverless function).
//
// A member who has signed in (Google or email) gives their mobile number and email. The email is confirmed with a
// 6-digit code (skipped when Google has already verified that exact address), then the login is linked to a member:
//   1. a member whose email on record matches            -> linked
//   2. else the one member whose mobile matches (and who has no different email on record) -> linked
//   3. anything else (no match, several matches, profile already linked, email used by another profile, blocked)
//      -> a normal link request for club staff, as before.
// Writes use the Firebase Admin SDK, so no database rules change is needed.
// Env: FIREBASE_SERVICE_ACCOUNT, and SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM for the code emails.
const crypto = require('crypto');
const { normEmail, emailKey, last10 } = require('../shared/emailkey.js');

const DB_URL = 'https://deuceandsmash-club-default-rtdb.asia-southeast1.firebasedatabase.app';
const CODE_MS = 10 * 60 * 1000, MAX_TRIES = 5;
const LIMITS = { uid: [5, 3600e3], email: [3, 3600e3], uidDay: [15, 86400e3] }; // [max sends, window]
const clean = (s, n) => String(s == null ? '' : s).trim().slice(0, n);
const hash = (code, uid, salt) => crypto.createHash('sha256').update(`${code}:${uid}:${salt}`).digest('hex');

function realDeps() {
  let db = null, admin = null;
  const A = () => admin || (admin = { app: require('firebase-admin/app'), db: require('firebase-admin/database'), auth: require('firebase-admin/auth') });
  return {
    getDb() {
      if (!db) {
        const admin = A();
        if (!admin.app.getApps().length) admin.app.initializeApp({ credential: admin.app.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)), databaseURL: DB_URL });
        db = admin.db.getDatabase();
      }
      return db;
    },
    async verifyToken(idToken) { this.getDb(); return A().auth.getAuth().verifyIdToken(idToken); },
    async sendMail(to, code) {
      if (!process.env.SMTP_HOST) throw Object.assign(new Error('mail-not-configured'), { status: 503 });
      const t = require('nodemailer').createTransport({ host: process.env.SMTP_HOST, port: +(process.env.SMTP_PORT || 587), secure: +(process.env.SMTP_PORT || 587) === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
      await t.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject: `Your SmashDex code: ${code}`,
        text: `Your SmashDex code is ${code}. It works for 10 minutes. If you didn't ask for it, ignore this email.\n\nDeuce & Smash`,
        html: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#111"><p>Your SmashDex code is</p><p style="font-size:32px;letter-spacing:6px;font-weight:700;margin:6px 0">${code}</p><p>It works for 10 minutes. If you didn't ask for it, ignore this email.</p><p style="color:#666">Deuce &amp; Smash</p></div>` });
    },
    now: () => Date.now(),
  };
}

// Counts a send against a window; returns false when over the limit.
async function hit(d, path, [max, win], now) {
  const r = d.ref(path), v = (await r.get()).val();
  const cur = v && now - v.since < win ? v : { n: 0, since: now };
  if (cur.n >= max) return false;
  await r.set({ n: cur.n + 1, since: cur.since });
  return true;
}

async function finish(d, uid, pend, now) {
  const emailNorm = normEmail(pend.email), key = emailKey(pend.email), p10 = last10(pend.phone);
  const [mSnap, idxSnap, b1, b2] = await Promise.all([d.ref('members').get(), d.ref(`emailIndex/${key}`).get(), d.ref(`linkBlocks/uid_${uid}`).get(), d.ref(`linkBlocks/email_${key}`).get()]);
  const members = mSnap.val() || {}, idx = idxSnap.val();
  const ids = Object.keys(members).filter(id => members[id]);
  const byEmail = ids.filter(id => normEmail(members[id].email) === emailNorm);
  const byPhone = p10.length === 10 ? ids.filter(id => last10(members[id].phone || members[id].mobile) === p10) : [];
  let target = null, how = '', reason = '';
  if (b1.exists() || b2.exists()) reason = 'blocked';
  else if (byEmail.length === 1) { target = byEmail[0]; how = 'email'; }
  else if (byEmail.length > 1) reason = 'several members share this email';
  else if (byPhone.length === 1) {
    const m = members[byPhone[0]];
    if (m.email && normEmail(m.email) !== emailNorm) reason = 'mobile matches but the email on record is different';
    else { target = byPhone[0]; how = 'phone'; }
  } else if (byPhone.length > 1) reason = 'mobile matches several members';
  else reason = 'no member with this mobile or email';
  if (target && members[target].smashdexUid && members[target].smashdexUid !== uid) { reason = 'profile is already linked to another login'; target = null; }
  if (target && idx && idx !== target) { reason = 'this email is already linked to another profile'; target = null; }

  const upd = { [`linkCodes/${uid}`]: null };
  if (target) {
    const m = members[target];
    upd[`links/${uid}`] = target;
    upd[`members/${target}/smashdexUid`] = uid;
    upd[`members/${target}/smashdexEmail`] = pend.email;
    upd[`members/${target}/emailVerifiedAt`] = now;
    if (!m.email) upd[`members/${target}/email`] = pend.email;
    if (!(m.phone || m.mobile) && p10.length === 10) upd[`members/${target}/phone`] = clean(pend.phone, 16);
    upd[`emailIndex/${key}`] = target;
    upd[`linkRequests/${uid}`] = null;
    upd[`autoLinks/${now}_${uid.slice(0, 6)}`] = { uid, mid: target, name: m.name || '', email: pend.email, how, claimedName: pend.req.name || '', at: now };
    await d.ref().update(upd);
    return { linked: true, how };
  }
  upd[`linkRequests/${uid}`] = { name: pend.req.name || '', phone: clean(pend.phone, 16), dexNo: pend.req.dexNo || null, playTimes: pend.req.playTimes || [], playWays: pend.req.playWays || [], email: pend.email, at: new Date(now).toISOString(), emailVerified: true, autoNote: reason, ...(pend.req.invite ? { invite: pend.req.invite } : {}) };
  await d.ref().update(upd);
  return { queued: true };
}

function makeHandler(deps) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const out = (code, body) => res.status(code).json(body);
    try {
      if (req.method !== 'POST') return out(405, { error: 'method' });
      const b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      let tok; try { tok = await deps.verifyToken(String(b.idToken || '')); } catch (e) { return out(401, { error: 'signin' }); }
      const uid = tok.uid, d = deps.getDb(), now = deps.now();

      if ((await d.ref(`links/${uid}`).get()).exists()) return out(200, { linked: true });

      if (b.action === 'send') {
        const email = clean(b.email, 120), phone = clean(b.phone, 16);
        if (!normEmail(email)) return out(400, { error: 'email', message: 'Enter a valid email address.' });
        if (last10(phone).length !== 10) return out(400, { error: 'phone', message: 'Enter your 10-digit mobile number.' });
        const r = b.req || {};
        const pend = { email, phone, req: { name: clean(r.name, 40), dexNo: +r.dexNo || null, playTimes: (r.playTimes || []).slice(0, 5).map(x => clean(x, 40)), playWays: (r.playWays || []).slice(0, 6).map(x => clean(x, 40)), invite: clean(r.invite, 60) } };
        if (!pend.req.name) return out(400, { error: 'name', message: 'Enter your name.' });
        // Google already verified exactly this address: no code needed
        if (tok.email_verified && normEmail(tok.email) === normEmail(email)) return out(200, await finish(d, uid, pend, now));
        const ok = await hit(d, `linkRate/uid_${uid}`, LIMITS.uid, now) && await hit(d, `linkRate/day_${uid}`, LIMITS.uidDay, now) && await hit(d, `linkRate/email_${emailKey(email)}`, LIMITS.email, now);
        if (!ok) return out(429, { error: 'rate', message: 'Too many codes requested. Try again in an hour, or message the club on WhatsApp.' });
        const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0'), salt = crypto.randomBytes(8).toString('hex');
        await d.ref(`linkCodes/${uid}`).set({ ...pend, salt, hash: hash(code, uid, salt), exp: now + CODE_MS, tries: 0 });
        try { await deps.sendMail(email, code); }
        catch (e) { await d.ref(`linkCodes/${uid}`).remove(); return out(e.status || 502, { error: 'mail', message: 'We could not send the code just now. Message the club on WhatsApp instead.' }); }
        return out(200, { codeSent: true });
      }

      if (b.action === 'verify') {
        const ref = d.ref(`linkCodes/${uid}`), c = (await ref.get()).val();
        if (!c || now > c.exp) return out(400, { error: 'expired', message: 'That code has expired. Ask for a new one.' });
        if (c.tries >= MAX_TRIES) { await ref.remove(); return out(429, { error: 'locked', message: 'Too many wrong codes. Ask for a new one.' }); }
        const given = String(b.code || '').replace(/\D/g, '');
        const good = given.length === 6 && crypto.timingSafeEqual(Buffer.from(hash(given, uid, c.salt)), Buffer.from(c.hash));
        if (!good) { await ref.update({ tries: c.tries + 1 }); return out(400, { error: 'wrong', message: `That code isn't right. ${MAX_TRIES - c.tries - 1} tries left.` }); }
        return out(200, await finish(d, uid, c, now));
      }
      return out(400, { error: 'action' });
    } catch (e) { console.error('link', e); return out(500, { error: 'server', message: 'Something went wrong. Message the club on WhatsApp.' }); }
  };
}

module.exports = makeHandler(realDeps());
module.exports.makeHandler = makeHandler;
