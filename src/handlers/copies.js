// GET /api/copies : Solana tokens named QTC or Quantus that are not the real QTC. Cached 10 min.

import { loadConfig } from '../config.js';
import { findCopies } from '../copies.js';
import { allow, send } from '../http.js';
import { safeFetch } from '../hosts.js';

export function create({ cfg = loadConfig, fetchImpl = safeFetch, sleep } = {}) {
  return async function copies(req, res) {
    if (!allow(req, res, ['GET'])) return;
    try {
      const c = cfg();
      const r = await findCopies({ base: c.jupBase, apiKey: c.jupApiKey, fetchImpl, sleep, exclude: [c.mint] });
      if (!r.ok) return send(res, 502, { ok: false, error: 'upstream', message: 'Jupiter did not answer. Try again in a minute.' });
      return send(res, 200, { ok: true, copies: r.copies, real: r.real, checked_at: Math.floor(Date.now() / 1000) }, 'public, s-maxage=600, stale-while-revalidate=600');
    } catch {
      return send(res, 500, { ok: false, error: 'internal', message: 'The copies list is not available right now.' });
    }
  };
}

export default create();
