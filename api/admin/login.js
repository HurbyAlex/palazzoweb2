/* POST /api/admin/login { password } */
'use strict';

const { send, readBody, sameOrigin } = require('../../lib/http');
const auth = require('../../lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false }); }
  if (!sameOrigin(req)) return send(res, 403, { ok: false, error: 'Zakázáno' });
  let body = {};
  try { body = await readBody(req, 4096); } catch (e) { return send(res, 400, { ok: false }); }
  try {
    const r = await auth.login(req, String(body.password || ''));
    if (!r.ok) return send(res, r.status, { ok: false, error: r.error });
    res.setHeader('Set-Cookie', r.cookie);
    return send(res, 200, { ok: true });
  } catch (e) {
    console.error('ADMIN_LOGIN_FAILED', e.message);
    return send(res, 500, { ok: false, error: 'Přihlášení se nezdařilo.' });
  }
};
