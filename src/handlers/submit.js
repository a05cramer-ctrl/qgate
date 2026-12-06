// POST /api/submit {signedData} : 1Click submit-intent. Only raw_ed25519, and the payload's
// signer must be the key that signed it.

import { loadConfig } from '../config.js';
import { allow, readBody, send } from '../http.js';
import { makeOneClick, submitRequest } from '../intents.js';

export function create({ cfg = loadConfig, oneClick = (c) => makeOneClick({ jwt: c.oneClickJwt }) } = {}) {
  return async function submit(req, res) {
    if (!allow(req, res, ['POST'])) return;
    const input = readBody(req, 16_000);
    if (input.bad) return send(res, 400, { ok: false, error: 'bad_request', message: 'Send a JSON body.' });
    const q = submitRequest(input);
    if (q.error) return send(res, 400, { ok: false, error: 'bad_request', message: q.error });
    try {
      const r = await oneClick(cfg()).submitIntent(q.body);
      if (!r.ok) return send(res, r.status >= 400 && r.status < 500 ? 422 : 502, { ok: false, error: 'not_submitted', message: `1Click: ${r.error}` });
      return send(res, 200, { ok: true, intentHash: r.intentHash, correlationId: r.correlationId });
    } catch {
      return send(res, 500, { ok: false, error: 'internal', message: 'The signed intent could not be sent right now.' });
    }
  };
}

export default create();
