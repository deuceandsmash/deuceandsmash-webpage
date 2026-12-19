// The Holiday Smashdown registration endpoint (Vercel serverless function).
// Writes with the Firebase Admin SDK, so no database rules change is needed.
// Needs FIREBASE_SERVICE_ACCOUNT (service-account JSON) in the Vercel environment variables.
// Delete this file (and the env var) after the event to close it fully.
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');

const DB_URL = 'https://deuceandsmash-club-default-rtdb.asia-southeast1.firebasedatabase.app';
const NODE = 'santaSmashCup'; // node name kept from the first version
// Events that share this endpoint and the same database node. Each entry carries a `category`.
const EVENTS = {
  smashdown: { cap: 24, closesAt: Date.parse('2026-12-19T18:00:00+05:30') }, // 6 PM IST
  padel:     { cap: 40, closesAt: Date.parse('2026-12-20T17:00:00+05:30') }, // Padel All the Way, 5 PM IST on the day
};
const BANDS = ['Fresh Grip', 'Rally Ready', 'Net Worker', 'Court Craft', 'Smash Stack', 'Deuce Dealer', 'Por Tres Royalty', 'D&S member', 'Unrated'];

function getDb() {
  if (!getApps().length) {
    initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)), databaseURL: DB_URL });
  }
  return getDatabase();
}
const last10 = s => String(s || '').replace(/\D/g, '').slice(-10);
const clean = (s, n) => String(s == null ? '' : s).trim().slice(0, n);
const catOf = r => r.category || 'smashdown'; // entries saved before categories existed are Smashdown
const active = (regs, cat) => Object.values(regs || {}).filter(r => r && r.paymentStatus !== 'rejected' && catOf(r) === cat);

async function findMember(d, phone) {
  const snap = await d.ref('members').get();
  const all = snap.val() || {};
  for (const [key, m] of Object.entries(all)) {
    if (m && last10(m.phone || m.mobile) === phone) return { key, name: m.name || m.fullName || null };
  }
  return null;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const d = getDb();

    if (req.method === 'GET') {
      const cat = req.query && req.query.event === 'padel' ? 'padel' : 'smashdown';
      const snap = await d.ref(`${NODE}/registrants`).get();
      const n = active(snap.val(), cat).length;
      return res.status(200).json({ full: n >= EVENTS[cat].cap, closed: Date.now() >= EVENTS[cat].closesAt });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'method' });

    const b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const cat = b.event === 'padel' ? 'padel' : 'smashdown';
    const { cap: CAP, closesAt: CLOSES_AT } = EVENTS[cat];
    const phone = last10(b.phone);
    if (phone.length !== 10) return res.status(400).json({ error: 'invalid_phone' });
    if (Date.now() >= CLOSES_AT) return res.status(403).json({ error: 'closed' });

    if (b.action === 'check') {
      const snap = await d.ref(`${NODE}/registrants`).get();
      if (active(snap.val(), cat).some(r => last10(r.phone) === phone)) return res.status(200).json({ duplicate: true });
      const member = await findMember(d, phone);
      return res.status(200).json({ duplicate: false, member: !!member });
    }

    if (b.action === 'register') {
      const name = clean(b.name, 80);
      const utr = clean(b.utr, 40).replace(/\s+/g, '');
      const shot = String(b.screenshot || '');
      if (!name) return res.status(400).json({ error: 'invalid_name' });
      if (!/^[A-Za-z0-9]{6,30}$/.test(utr)) return res.status(400).json({ error: 'invalid_utr' });
      if (!/^data:image\/jpeg;base64,/.test(shot) || shot.length > 900000) return res.status(400).json({ error: 'invalid_screenshot' });

      const member = await findMember(d, phone);
      const answers = Array.isArray(b.assessmentAnswers) ? b.assessmentAnswers.slice(0, 4).map(Number).filter(n => n >= 0 && n <= 2) : null;
      const regsRef = d.ref(`${NODE}/registrants`);
      const key = regsRef.push().key;
      const record = {
        category: cat,
        name, phone,
        email: clean(b.email, 120) || null,
        memberKey: member ? member.key : null,
        memberName: member ? member.name : null,
        estimatedBand: clean(b.estimatedBand, 30) || 'Unrated',
        estimatedSdx: (Number.isFinite(+b.estimatedSdx) && b.estimatedSdx !== null && +b.estimatedSdx >= 0 && +b.estimatedSdx <= 7) ? Math.round(+b.estimatedSdx * 100) / 100 : null,
        sdxSource: member ? 'member' : (Number.isFinite(+b.estimatedSdx) && b.estimatedSdx !== null ? 'estimate' : 'unrated'),
        ratingScale: 'SDX',
        estimatedDex: clean(b.estimatedDex, 12) || null,
        assessmentAnswers: answers && answers.length ? answers : null,
        utr,
        hasScreenshot: true,
        paymentStatus: 'pending',
        registeredAt: Date.now(),
        whatsappSent: false,
      };

      // Atomic: the cap and the duplicate-phone check are re-evaluated against the live data.
      let outcome = 'ok';
      const tx = await regsRef.transaction(cur => {
        const regs = cur || {};
        const act = active(regs, cat);
        if (act.some(r => last10(r.phone) === phone)) { outcome = 'duplicate'; return; }
        if (act.length >= CAP) { outcome = 'full'; return; }
        outcome = 'ok';
        regs[key] = record;
        return regs;
      });
      if (!tx.committed) return res.status(409).json({ error: outcome === 'ok' ? 'conflict' : outcome });

      await d.ref(`${NODE}/screenshots/${key}`).set(shot);
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'bad_request' });
  } catch (e) {
    console.error('register error', e && e.message);
    return res.status(500).json({ error: 'server' });
  }
};
