// POST /api/quote : a 1Click quote for the SOL in the user's gate. Dry quotes show the preview;
// a real quote returns the 1Click deposit address the signed intent pays into.

import { loadConfig } from '../config.js';
import { allow, readBody, send } from '../http.js';
import { makeOneClick, quoteRequest, quoteView } from '../intents.js';

export function create({ cfg = loadConfig, oneClick = (c) => makeOneClick({ jwt: c.oneClickJwt }), now = () => Date.now() } = {}) {
  return async function quote(req, res) {
    if (!allow(req, res, ['POST'])) return;
    const input = readBody(req);
    if (input.bad) return send(res, 400, { ok: false, error: 'bad_request', message: 'Send a JSON body.' });
    const q = quoteRequest(input, now());
    if (q.error) return send(res, 400, { ok: false, error: 'bad_request', message: q.error });
    try {
      const r = await oneClick(cfg()).quote(q.body);
      if (!r.ok) return send(res, r.status >= 400 && r.status < 500 ? 422 : 502, { ok: false, error: 'no_quote', message: `1Click: ${r.error}` });
      return send(res, 200, quoteView(r.json));
    } catch {
      return send(res, 500, { ok: false, error: 'internal', message: 'No quote right now. Try again in a moment.' });
    }
  };
}

export default create();
