// GET /api/status?depositAddress=... : where the swap is (1Click status, mapped).

import { loadConfig } from '../config.js';
import { allow, query, send } from '../http.js';
import { isDepositAddress, makeOneClick, mapStatus } from '../intents.js';

export function create({ cfg = loadConfig, oneClick = (c) => makeOneClick({ jwt: c.oneClickJwt }) } = {}) {
  return async function status(req, res) {
    if (!allow(req, res, ['GET'])) return;
    const depositAddress = query(req, 'depositAddress');
    if (!isDepositAddress(depositAddress)) return send(res, 400, { ok: false, error: 'bad_request', message: 'depositAddress is missing or malformed.' });
    try {
      const r = await oneClick(cfg()).status(depositAddress);
      if (!r.ok) return send(res, r.status === 404 ? 404 : 502, { ok: false, error: 'no_status', message: `1Click: ${r.error}` });
      return send(res, 200, mapStatus(r.json));
    } catch {
      return send(res, 500, { ok: false, error: 'internal', message: 'The status could not be read right now.' });
    }
  };
}

export default create();
