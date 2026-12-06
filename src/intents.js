// NEAR Intents for the gate. Pure helpers (shared with the browser) plus the three server clients:
//   bridge  : the POA bridge JSON-RPC (deposit_address, recent_deposits)  - server only, the
//             endpoint answers 403 to browsers
//   near    : mt_balance_of on intents.near through NEAR RPC (two RPCs, the second as fallback)
//   oneClick: 1Click quote / generate-intent / submit-intent / status
// `fetchImpl` is injected everywhere; tests never touch the network.

import { b58decode } from './base58.js';
import {
  BRIDGE_CHAIN,
  BRIDGE_RPC,
  DEADLINE_MS,
  DESTINATIONS,
  INTENTS_CONTRACT,
  MAX_AMOUNT,
  NEAR_RPCS,
  ONECLICK_BASE,
  ONECLICK_TIMEOUT_MS,
  QUOTE_WAIT_MS,
  REFERRAL,
  SLIPPAGE_TOLERANCE,
  SOL_ASSET,
  USER_AGENT,
} from './constants.js';
import { safeFetch } from './hosts.js';
import { parseQuantusAddress, quantusAddress } from './quantus.js';

export const HEX64 = /^[0-9a-f]{64}$/;
const BASE58_SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DEPOSIT_ADDR = /^[A-Za-z0-9._:-]{8,128}$/;

// ---- pure ---------------------------------------------------------------------------------------
const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');

/** A Solana public key (base58 string, Uint8Array or PublicKey) -> its NEAR Intents account id. */
export function accountIdOf(pubkey) {
  let bytes = null;
  if (typeof pubkey === 'string') bytes = b58decode(pubkey);
  else if (pubkey instanceof Uint8Array) bytes = pubkey;
  else if (pubkey && typeof pubkey.toBytes === 'function') bytes = pubkey.toBytes();
  if (!bytes || bytes.length !== 32) throw new Error('not a 32-byte public key');
  return hex(bytes);
}

/** A Solana address that really is 32 bytes. */
export function isSolanaAddress(text) {
  if (typeof text !== 'string' || !BASE58_SOL.test(text)) return false;
  const b = b58decode(text);
  return !!b && b.length === 32;
}

export const isDepositAddress = (v) => typeof v === 'string' && DEPOSIT_ADDR.test(v);

/** null when the recipient fits the destination asset, else the reason. */
export function recipientProblem(destinationAsset, recipient) {
  const d = DESTINATIONS[destinationAsset];
  if (!d) return 'That destination is not one the gate serves.';
  if (d.recipient === 'quantus') {
    const r = parseQuantusAddress(recipient);
    return r.ok ? null : r.reason;
  }
  return isSolanaAddress(recipient) ? null : 'The recipient must be a Solana address.';
}

/** A positive integer string no larger than MAX_AMOUNT, or null. */
export function cleanAmount(v) {
  const s = typeof v === 'bigint' ? v.toString() : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : typeof v === 'string' ? v.trim() : '';
  if (!/^[1-9][0-9]{0,30}$/.test(s)) return null;
  return BigInt(s) <= MAX_AMOUNT ? s : null;
}

// a dry quote needs a recipient and a refund account even before the user has a wallet: these are
// used only for dry quotes, which never move anything
export const DRY_ACCOUNT = '0'.repeat(64);
export const DRY_QUANTUS = quantusAddress(new Uint8Array(32));
export const DRY_SOLANA = '11111111111111111111111111111111';

/**
 * The 1Click quote body, exactly as the gate sends it. The origin is always the SOL in the user's
 * NEAR Intents account; refunds go back there too.
 */
export function buildQuoteBody({ destinationAsset, amount, signerId, recipient, dry = false, now = Date.now() }) {
  return {
    dry: !!dry,
    swapType: 'EXACT_INPUT',
    slippageTolerance: SLIPPAGE_TOLERANCE,
    originAsset: SOL_ASSET,
    depositType: 'INTENTS',
    destinationAsset,
    amount: String(amount),
    refundTo: signerId,
    refundType: 'INTENTS',
    recipient,
    recipientType: 'DESTINATION_CHAIN',
    deadline: new Date(now + DEADLINE_MS).toISOString(),
    quoteWaitingTimeMs: QUOTE_WAIT_MS,
    referral: REFERRAL,
  };
}

/**
 * Validates what the browser asked for and returns { body } or { error }. Only the three
 * destinations; recipients checked per asset; the origin is fixed; dry quotes may leave the
 * signer and recipient out.
 */
export function quoteRequest(input, now = Date.now()) {
  if (!input || typeof input !== 'object') return { error: 'Send a JSON body.' };
  const destinationAsset = typeof input.destinationAsset === 'string' ? input.destinationAsset : '';
  if (!DESTINATIONS[destinationAsset]) return { error: 'That destination is not one the gate serves.' };
  if (input.originAsset !== undefined && input.originAsset !== SOL_ASSET) return { error: 'The gate only swaps the SOL in your gate.' };
  const amount = cleanAmount(input.amount);
  if (!amount) return { error: 'The amount must be a whole number of base units above zero.' };
  const dry = input.dry === true;
  let signerId = typeof input.signerId === 'string' ? input.signerId.toLowerCase() : '';
  let recipient = typeof input.recipient === 'string' ? input.recipient.trim() : '';
  if (dry && !signerId) signerId = DRY_ACCOUNT;
  if (!HEX64.test(signerId)) return { error: 'signerId must be the 64-character hex account of your Phantom key.' };
  if (dry && !recipient) recipient = DESTINATIONS[destinationAsset].recipient === 'quantus' ? DRY_QUANTUS : DRY_SOLANA;
  const bad = recipientProblem(destinationAsset, recipient);
  if (bad) return { error: bad };
  return { body: buildQuoteBody({ destinationAsset, amount, signerId, recipient, dry, now }) };
}

/** mt_balance_of view-call params for `accountId` and `tokenId`. */
export function balanceQuery(accountId, tokenId = SOL_ASSET) {
  const args = JSON.stringify({ account_id: accountId, token_id: tokenId });
  return {
    request_type: 'call_function',
    finality: 'final',
    account_id: INTENTS_CONTRACT,
    method_name: 'mt_balance_of',
    args_base64: btoa(args),
  };
}

/** A NEAR view result (array of bytes holding a JSON string) -> BigInt amount. Throws when odd. */
export function decodeBalance(result) {
  const bytes = result && Array.isArray(result.result) ? result.result : null;
  if (!bytes) throw new Error('NEAR answered without a result');
  const text = new TextDecoder().decode(Uint8Array.from(bytes));
  const v = JSON.parse(text);
  if (typeof v !== 'string' || !/^[0-9]+$/.test(v)) throw new Error('NEAR answered with a balance that is not a number');
  return BigInt(v);
}

export const STATUS = {
  PENDING_DEPOSIT: { phase: 'waiting', final: false, label: 'Waiting for the gate to be opened' },
  KNOWN_DEPOSIT_TX: { phase: 'processing', final: false, label: 'Signed intent received' },
  PROCESSING: { phase: 'processing', final: false, label: 'Crossing to the destination' },
  SUCCESS: { phase: 'done', final: true, label: 'Arrived' },
  INCOMPLETE_DEPOSIT: { phase: 'failed', final: false, label: 'The amount did not match the quote' },
  REFUNDED: { phase: 'refunded', final: true, label: 'Refunded to your gate' },
  FAILED: { phase: 'failed', final: true, label: 'The swap failed' },
};

/** 1Click /v0/status answer -> the small shape the page needs. */
export function mapStatus(j) {
  const raw = j && typeof j.status === 'string' ? j.status : 'UNKNOWN';
  const s = STATUS[raw] || { phase: 'processing', final: false, label: 'Working' };
  const d = (j && j.swapDetails) || {};
  const hashes = (list) =>
    (Array.isArray(list) ? list : [])
      .map((h) => (typeof h === 'string' ? { hash: h, explorerUrl: null } : h && typeof h.hash === 'string' ? { hash: h.hash, explorerUrl: typeof h.explorerUrl === 'string' && /^https:\/\//.test(h.explorerUrl) ? h.explorerUrl : null } : null))
      .filter(Boolean)
      .slice(0, 10);
  return {
    ok: true,
    status: raw,
    phase: s.phase,
    final: s.final,
    label: s.label,
    amount_in: d.amountInFormatted || null,
    amount_out: d.amountOutFormatted || null,
    amount_out_usd: d.amountOutUsd || null,
    refunded: d.refundedAmountFormatted || null,
    destination_txs: hashes(d.destinationChainTxHashes),
    near_txs: hashes(d.nearTxHashes),
    updated_at: (j && j.updatedAt) || null,
  };
}

/** generate-intent request body, or { error }. */
export function intentRequest(input) {
  if (!input || typeof input !== 'object') return { error: 'Send a JSON body.' };
  const signerId = typeof input.signerId === 'string' ? input.signerId.toLowerCase() : '';
  if (!HEX64.test(signerId)) return { error: 'signerId must be the 64-character hex account of your Phantom key.' };
  if (!isDepositAddress(input.depositAddress)) return { error: 'depositAddress is missing or malformed.' };
  return { body: { type: 'swap_transfer', standard: 'raw_ed25519', signerId, depositAddress: input.depositAddress } };
}

const ED = /^ed25519:([1-9A-HJ-NP-Za-km-z]+)$/;

/**
 * submit-intent request body, or { error }. The payload string is passed on byte for byte; its
 * signer_id must be the hex of the public key that signed it, and the signature must be 64 bytes.
 */
export function submitRequest(input) {
  const sd = input && typeof input === 'object' ? input.signedData || input : null;
  if (!sd || typeof sd !== 'object') return { error: 'Send signedData.' };
  if (sd.standard !== 'raw_ed25519') return { error: 'Only raw_ed25519 intents are accepted.' };
  if (typeof sd.payload !== 'string' || sd.payload.length < 2 || sd.payload.length > 8000) return { error: 'payload must be the intent string.' };
  const pk = typeof sd.public_key === 'string' && sd.public_key.match(ED);
  const sig = typeof sd.signature === 'string' && sd.signature.match(ED);
  const pkBytes = pk && b58decode(pk[1]);
  const sigBytes = sig && b58decode(sig[1]);
  if (!pkBytes || pkBytes.length !== 32) return { error: 'public_key must be ed25519:<base58 of 32 bytes>.' };
  if (!sigBytes || sigBytes.length !== 64) return { error: 'signature must be ed25519:<base58 of 64 bytes>.' };
  let payload;
  try {
    payload = JSON.parse(sd.payload);
  } catch {
    return { error: 'payload is not JSON.' };
  }
  if (!payload || typeof payload !== 'object' || payload.signer_id !== accountIdOf(pkBytes)) return { error: 'The payload was not made for this key.' };
  return { body: { type: 'swap_transfer', signedData: { standard: 'raw_ed25519', payload: sd.payload, public_key: sd.public_key, signature: sd.signature } } };
}

// ---- clients --------------------------------------------------------------------------------------
async function postJson(fetchImpl, url, body, { headers = {}, timeoutMs = 12_000 } = {}) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': USER_AGENT, ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    return { ok: false, status: 0, json: null, timeout: !!(err && err.name === 'TimeoutError') };
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* not json */
  }
  return { ok: res.ok, status: res.status, json };
}

/** The POA bridge (bridge.chaindefuser.com). No Origin header is ever sent. */
export function makeBridge({ fetchImpl = safeFetch, url = BRIDGE_RPC } = {}) {
  async function rpc(method, accountId) {
    const r = await postJson(fetchImpl, url, { jsonrpc: '2.0', id: 'dontcare', method, params: [{ account_id: accountId, chain: BRIDGE_CHAIN }] });
    if (!r.json || r.json.error || !r.json.result) {
      const why = r.status === 403 ? 'refused the request (403)' : r.status ? `answered ${r.status}` : 'did not answer';
      throw new Error(`the bridge ${r.json && r.json.error ? 'returned an error' : why}`);
    }
    return r.json.result;
  }
  return {
    async depositAddress(accountId) {
      const res = await rpc('deposit_address', accountId);
      if (!isSolanaAddress(res.address)) throw new Error('the bridge returned no Solana deposit address');
      return res.address;
    },
    async recentDeposits(accountId) {
      const res = await rpc('recent_deposits', accountId);
      const list = Array.isArray(res.deposits) ? res.deposits : [];
      return list.slice(0, 10).map((d) => ({
        tx_hash: typeof d.tx_hash === 'string' ? d.tx_hash : null,
        asset: d.defuse_asset_identifier || null,
        amount: d.amount !== undefined && d.amount !== null ? String(d.amount) : null,
        decimals: Number.isFinite(Number(d.decimals)) ? Number(d.decimals) : null,
        status: typeof d.status === 'string' ? d.status : null,
      }));
    },
  };
}

/** NEAR RPC view calls (first RPC, then the fallback). */
export function makeNear({ fetchImpl = safeFetch, rpcs = NEAR_RPCS } = {}) {
  return {
    async intentsBalance(accountId, tokenId = SOL_ASSET) {
      let last = null;
      for (const url of rpcs) {
        const r = await postJson(fetchImpl, url, { jsonrpc: '2.0', id: 'qgate', method: 'query', params: balanceQuery(accountId, tokenId) }, { timeoutMs: 8_000 });
        if (r.json && r.json.result && !r.json.error && !r.json.result.error) {
          try {
            return decodeBalance(r.json.result);
          } catch (err) {
            last = err;
            continue;
          }
        }
        last = new Error(`NEAR RPC ${r.status ? `answered ${r.status}` : 'did not answer'}`);
      }
      throw last || new Error('NEAR RPC did not answer');
    },
  };
}

/** 1Click. ONECLICK_JWT (optional) goes in Authorization; it is never logged or returned. */
export function makeOneClick({ fetchImpl = safeFetch, base = ONECLICK_BASE, jwt = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const headers = jwt ? { Authorization: `Bearer ${jwt}` } : {};
  const errorOf = (r) => {
    const m = r.json && (r.json.message || r.json.error);
    return typeof m === 'string' ? m.slice(0, 200) : r.timeout ? 'timed out' : r.status ? `answered ${r.status}` : 'did not answer';
  };
  const retryable = (r) => r.timeout || r.status === 0 || r.status === 502 || r.status === 503 || r.status === 504 || (r.status === 500 && /timeout/i.test(errorOf(r)));

  return {
    /** -> { ok, status, json, error } (one retry on a timeout-type failure). */
    async quote(body) {
      let r = await postJson(fetchImpl, `${base}/v0/quote`, body, { headers, timeoutMs: ONECLICK_TIMEOUT_MS });
      if (!r.ok && retryable(r)) {
        await sleep(400);
        r = await postJson(fetchImpl, `${base}/v0/quote`, body, { headers, timeoutMs: ONECLICK_TIMEOUT_MS });
      }
      return r.ok && r.json && r.json.quote ? { ok: true, status: r.status, json: r.json } : { ok: false, status: r.status || 502, error: errorOf(r) };
    },
    async generateIntent(body) {
      const r = await postJson(fetchImpl, `${base}/v0/generate-intent`, body, { headers, timeoutMs: 20_000 });
      const intent = r.json && r.json.intent;
      if (!r.ok || !intent || typeof intent.payload !== 'string') return { ok: false, status: r.status || 502, error: errorOf(r) };
      return { ok: true, intent: { standard: intent.standard, payload: intent.payload }, correlationId: r.json.correlationId || null };
    },
    async submitIntent(body) {
      const r = await postJson(fetchImpl, `${base}/v0/submit-intent`, body, { headers, timeoutMs: 20_000 });
      if (!r.ok || !r.json) return { ok: false, status: r.status || 502, error: errorOf(r) };
      return { ok: true, intentHash: r.json.intentHash || null, correlationId: r.json.correlationId || null };
    },
    async status(depositAddress) {
      let res;
      try {
        res = await fetchImpl(`${base}/v0/status?depositAddress=${encodeURIComponent(depositAddress)}`, {
          headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...headers },
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        return { ok: false, status: 502, error: 'did not answer' };
      }
      let json = null;
      try {
        json = await res.json();
      } catch {
        /* not json */
      }
      if (!res.ok || !json) return { ok: false, status: res.status || 502, error: errorOf({ json, status: res.status }) };
      return { ok: true, json };
    },
  };
}

/** The quote fields the page shows (the full answer stays on the server side of the wire too). */
export function quoteView(j) {
  const q = (j && j.quote) || {};
  return {
    ok: true,
    dry: !!(j.quoteRequest && j.quoteRequest.dry),
    deposit_address: q.depositAddress || null,
    amount_in: q.amountIn || null,
    amount_in_formatted: q.amountInFormatted || null,
    amount_out: q.amountOut || null,
    amount_out_formatted: q.amountOutFormatted || null,
    min_amount_out: q.minAmountOut || null,
    amount_out_usd: q.amountOutUsd || null,
    amount_in_usd: q.amountInUsd || null,
    time_estimate: Number.isFinite(Number(q.timeEstimate)) ? Number(q.timeEstimate) : null,
    deadline: q.deadline || null,
    correlation_id: j.correlationId || null,
  };
}
