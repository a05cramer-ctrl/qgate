// The copies: Solana tokens that call themselves QTC or Quantus. The real QTC lives on Quantus;
// its only Solana form is the NEAR-Intents-issued SPL (Bn9o…), which is never listed as a copy.

import { COPIES_MAX, COPY_GAP_MS, COPY_RE, COPY_TERMS, QTC_SOL_MINT } from './constants.js';
import { safeFetch } from './hosts.js';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

/** Jupiter search rows -> the copies (deduped, the real asset and `exclude` left out, biggest first). */
export function filterCopies(rows, exclude = []) {
  const skip = new Set([QTC_SOL_MINT, ...exclude.filter(Boolean)]);
  const seen = new Map();
  for (const t of Array.isArray(rows) ? rows : []) {
    const mint = t && (t.id || t.mint || t.address);
    if (typeof mint !== 'string' || skip.has(mint) || seen.has(mint)) continue;
    const name = typeof t.name === 'string' ? t.name.slice(0, 60) : '';
    const symbol = typeof t.symbol === 'string' ? t.symbol.slice(0, 20) : '';
    if (!COPY_RE.test(symbol) && !COPY_RE.test(name)) continue;
    seen.set(mint, {
      name,
      symbol,
      mint,
      mcap: num(t.mcap !== undefined ? t.mcap : t.fdv),
      holderCount: num(t.holderCount),
      icon: typeof t.icon === 'string' && /^https:\/\//.test(t.icon) ? t.icon : null,
    });
  }
  return [...seen.values()].sort((a, b) => (b.mcap || 0) - (a.mcap || 0)).slice(0, COPIES_MAX);
}

/** Searches Jupiter for each term, one at a time with a gap (the keyless API is rate limited). */
export async function findCopies({ base, apiKey = null, fetchImpl = safeFetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), exclude = [] }) {
  const rows = [];
  let answered = 0;
  for (let i = 0; i < COPY_TERMS.length; i++) {
    if (i) await sleep(COPY_GAP_MS);
    try {
      const headers = { Accept: 'application/json' };
      if (apiKey) headers['x-api-key'] = apiKey;
      const res = await fetchImpl(`${base}/tokens/v2/search?query=${encodeURIComponent(COPY_TERMS[i])}`, { headers, signal: AbortSignal.timeout(8_000) });
      if (!res.ok) continue;
      const j = await res.json();
      if (Array.isArray(j)) {
        answered += 1;
        rows.push(...j);
      }
    } catch {
      /* one term failing leaves the other */
    }
  }
  return { ok: answered > 0, copies: filterCopies(rows, exclude), real: { mint: QTC_SOL_MINT, chain: 'Quantus', symbol: 'QTC' } };
}
