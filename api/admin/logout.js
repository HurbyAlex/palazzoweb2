/* POST /api/admin/logout */
'use strict';

const { send } = require('../../lib/http');
const auth = require('../../lib/auth');

module.exports = async function handler(req, res) {
  res.setHeader('Set-Cookie', auth.logoutCookie());
  return send(res, 200, { ok: true });
};
