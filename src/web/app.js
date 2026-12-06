// QUANTUM GATE in the browser: everything the page needs to move SOL from Phantom into the real
// QTC through NEAR Intents. Phantom signs two things: the load transaction (SOL into the user's
// own NEAR Intents deposit address + the 0.5% fee) and the 1Click intent message. Nothing here
// holds a key; the server only proxies 1Click, the bridge, NEAR RPC and the Solana RPC.

import { DESTINATIONS, FEE_BPS, MIN_GATE_LAMPORTS, QTC_ASSET, QTC_SOL_ASSET, SOL_ASSET } from '../constants.js';
import { buildDepositTx, feeOf, lamportsOf } from '../gatetx.js';
import { accountIdOf, isSolanaAddress } from '../intents.js';
import { b58encode } from '../base58.js';
import { parseQuantusAddress } from '../quantus.js';

export { DESTINATIONS, FEE_BPS, MIN_GATE_LAMPORTS, QTC_ASSET, QTC_SOL_ASSET, SOL_ASSET, accountIdOf, feeOf, isSolanaAddress, lamportsOf, parseQuantusAddress };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bytesToB64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
};

// ---- the site's endpoints ------------------------------------------------------------------------
async function getJson(url, init) {
  let res;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error('The network is not answering. Check your connection and try again.');
  }
  let j = null;
  try {
    j = await res.json();
  } catch {
    /* not json */
  }
  if (!res.ok || (j && j.ok === false)) {
    const e = new Error((j && (j.message || j.error)) || `The server answered ${res.status}.`);
    e.status = res.status;
    throw e;
  }
  return j;
}
const post = (url, body) => getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const api = {
  fee: () => getJson('/api/fee'),
  gate: (account) => getJson(`/api/gate?account=${encodeURIComponent(account)}`),
  quote: (body) => post('/api/quote', body),
  intent: (body) => post('/api/intent', body),
  submit: (signedData) => post('/api/submit', { signedData }),
  status: (depositAddress) => getJson(`/api/status?depositAddress=${encodeURIComponent(depositAddress)}`),
  copies: () => getJson('/api/copies'),
  stats: () => getJson('/api/stats'),
};

let rpcId = 0;
export async function rpc(method, params = []) {
  const j = await getJson('/api/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  if (j.error) throw new Error(j.error.message || 'RPC error');
  return j.result;
}

// ---- Phantom -------------------------------------------------------------------------------------
export function provider() {
  const p = (window.phantom && window.phantom.solana) || window.solana;
  return p && p.isPhantom ? p : null;
}

export async function connect({ silent = false } = {}) {
  const p = provider();
  if (!p) throw new Error('NO_PHANTOM');
  const r = await p.connect(silent ? { onlyIfTrusted: true } : undefined);
  const pk = (r && r.publicKey) || p.publicKey;
  return pk.toBase58();
}

export async function disconnect() {
  const p = provider();
  if (p && p.disconnect) await p.disconnect().catch(() => {});
}

export async function solBalance(owner) {
  const r = await rpc('getBalance', [owner, { commitment: 'confirmed' }]);
  return BigInt((r && r.value) || 0);
}

/** A dry quote for the preview. Before a wallet is connected the server fills the dry-only defaults. */
export function preview({ destinationAsset, lamports, signerId, recipient }) {
  const body = { dry: true, destinationAsset, amount: String(lamports) };
  if (signerId) body.signerId = signerId;
  if (recipient) body.recipient = recipient;
  return api.quote(body);
}

/** Waits for a Solana signature (confirmed), up to `ms`. -> 'confirmed' | 'failed' | 'pending'. */
export async function confirm(sig, ms = 75_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await sleep(2000);
    const st = await rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: false }]).catch(() => null);
    const v = st && st.value && st.value[0];
    if (v && v.err) return 'failed';
    if (v && (v.confirmationStatus === 'confirmed' || v.confirmationStatus === 'finalized')) return 'confirmed';
  }
  return 'pending';
}

/**
 * STEP 1: one Phantom transaction: `lamports` to the user's NEAR Intents deposit address on
 * Solana, the fee to the fee wallet, a memo. -> { sig, feeLamports, totalLamports }.
 */
export async function loadGate({ owner, depositAddress, feeWallet, feeBps, lamports }) {
  if (!isSolanaAddress(depositAddress)) throw new Error('The gate has no deposit address yet. Reload and try again.');
  const bh = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const built = buildDepositTx({ owner, depositAddress, feeWallet, lamports, feeBps, blockhash: bh.value.blockhash });
  const p = provider();
  let sig;
  if (p.signAndSendTransaction) {
    const r = await p.signAndSendTransaction(built.tx);
    sig = typeof r === 'string' ? r : r && r.signature;
  } else {
    const signed = await p.signTransaction(built.tx);
    sig = await rpc('sendTransaction', [bytesToB64(signed.serialize()), { encoding: 'base64', maxRetries: 5 }]);
  }
  if (!sig) throw new Error('Phantom did not return a signature.');
  return { sig, feeLamports: built.feeLamports, totalLamports: built.totalLamports };
}

/** Polls the gate balance until it is at least `min` (BigInt) or `ms` passes. onTick(gate). */
export async function waitCredited(account, min, { ms = 8 * 60_000, onTick = () => {}, stop = () => false } = {}) {
  const end = Date.now() + ms;
  while (Date.now() < end && !stop()) {
    const g = await api.gate(account).catch(() => null);
    if (g) onTick(g);
    if (g && g.balance !== null && BigInt(g.balance) >= min) return g;
    await sleep(5000);
  }
  return null;
}

/**
 * STEP 2: quote the whole gate balance to the destination, have Phantom sign the intent message,
 * submit it. -> { depositAddress, quote, intentHash }.
 */
export async function openGate({ owner, destinationAsset, recipient, amount, onStage = () => {} }) {
  const signerId = accountIdOf(owner);
  onStage('quote');
  const q = await api.quote({ dry: false, destinationAsset, amount: String(amount), signerId, recipient });
  if (!q.deposit_address) throw new Error('1Click returned no deposit address for this quote. Try again.');
  onStage('intent', q);
  const gi = await api.intent({ signerId, depositAddress: q.deposit_address });
  const payload = gi.intent && gi.intent.payload;
  if (typeof payload !== 'string') throw new Error('1Click returned no intent to sign.');
  onStage('sign', q);
  const p = provider();
  const r = await p.signMessage(new TextEncoder().encode(payload), 'utf8');
  const sig = r && (r.signature || r);
  if (!sig || sig.length !== 64) throw new Error('Phantom did not return a signature.');
  onStage('submit', q);
  const pub = r.publicKey && r.publicKey.toBytes ? r.publicKey.toBytes() : p.publicKey.toBytes();
  const sub = await api.submit({ standard: 'raw_ed25519', payload, public_key: `ed25519:${b58encode(pub)}`, signature: `ed25519:${b58encode(new Uint8Array(sig))}` });
  return { depositAddress: q.deposit_address, quote: q, intentHash: sub.intentHash };
}

/** Polls 1Click until the swap is final or `ms` passes. onUpdate(status). */
export async function track(depositAddress, { ms = 15 * 60_000, onUpdate = () => {}, stop = () => false } = {}) {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end && !stop()) {
    const s = await api.status(depositAddress).catch(() => null);
    if (s) {
      last = s;
      onUpdate(s);
      if (s.final) return s;
    }
    await sleep(3000);
  }
  return last;
}

// ---- formatting ------------------------------------------------------------------------------------
export const fmt = {
  sol(lamports, max = 4) {
    const n = Number(BigInt(lamports)) / 1e9;
    return n.toLocaleString('en-US', { maximumFractionDigits: n > 0 && n < 0.001 ? 6 : max });
  },
  num(v, max = 2) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
    return n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 6 : max });
  },
  usd(v) {
    const n = Number(v);
    if (v === null || v === undefined || !Number.isFinite(n)) return '—';
    if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}k`;
    return `$${n.toFixed(n < 1 ? 4 : 2)}`;
  },
  short: (s, a = 4, b = 4) => (typeof s === 'string' && s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s || ''),
};
