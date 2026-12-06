// POST /api/intent {depositAddress, signerId} : 1Click generate-intent -> the exact payload string
// Phantom signs (signMessage). The payload is passed through untouched.

import { loadConfig } from '../config.js';
import { allow, readBody, send } from '../http.js';
import { intentRequest, makeOneClick } from '../intents.js';

export function create({ cfg = loadConfig, oneClick = (c) => makeOneClick({ jwt: c.oneClickJwt }) } = {}) {
  return async function intent(req, res) {
    if (!allow(req, res, ['POST'])) return;
    const input = readBody(req);
    if (input.bad) return send(res, 400, { ok: false, error: 'bad_request', message: 'Send a JSON body.' });
    const q = intentRequest(input);
    if (q.error) return send(res, 400, { ok: false, error: 'bad_request', message: q.error });
    try {
      const r = await oneClick(cfg()).generateIntent(q.body);
      if (!r.ok) return send(res, r.status >= 400 && r.status < 500 ? 422 : 502, { ok: false, error: 'no_intent', message: `1Click: ${r.error}` });
      return send(res, 200, { ok: true, intent: r.intent, correlationId: r.correlationId });
    } catch {
      return send(res, 500, { ok: false, error: 'internal', message: 'The intent could not be made right now.' });
    }
  };
}

export default create();
