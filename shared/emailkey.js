// Email and phone normalisation shared by the SmashDex sign-in function (api/link.js) and /admin.
// One mailbox must map to one key, so a.b@gmail.com, ab@gmail.com and ab+club@googlemail.com are the same.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EmailKey = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const normEmail = e => {
    e = String(e || '').trim().toLowerCase();
    const at = e.lastIndexOf('@'); if (at < 1) return '';
    let local = e.slice(0, at).split('+')[0], dom = e.slice(at + 1);
    if (!local || !dom || dom.indexOf('.') < 0) return '';
    if (dom === 'googlemail.com') dom = 'gmail.com';
    if (dom === 'gmail.com') local = local.replace(/\./g, '');
    return local + '@' + dom;
  };
  // Firebase keys can't hold . # $ / [ ]
  const emailKey = e => normEmail(e).replace(/[.#$/\[\]]/g, ',');
  const last10 = s => String(s || '').replace(/\D/g, '').slice(-10);
  return { normEmail, emailKey, last10 };
});
