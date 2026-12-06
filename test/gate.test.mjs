// The gate: Quantus addresses, NEAR Intents account ids, the 1Click bodies, the proxies' checks,
// mt_balance_of encoding, the load transaction, status mapping, the copies filter, the host
// allowlist and the handlers' answers. No network: every fetch is a fake.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { Keypair, PublicKey, SystemProgram, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519';
import { blake2b } from '../src/blake2b.js';
import { b58decode, b58encode } from '../src/base58.js';
import { parseQuantusAddress, quantusAddress } from '../src/quantus.js';
import {
  DRY_ACCOUNT,
  DRY_QUANTUS,
  accountIdOf,
  balanceQuery,
  buildQuoteBody,
  decodeBalance,
  intentRequest,
  makeBridge,
  makeNear,
  makeOneClick,
  mapStatus,
  quoteRequest,
  submitRequest,
} from '../src/intents.js';
import { MEMO_PROGRAM, buildDepositTx, feeOf, lamportsOf } from '../src/gatetx.js';
import { filterCopies, findCopies } from '../src/copies.js';
import { guard, hostAllowed } from '../src/hosts.js';
import { QTC_ASSET, QTC_SOL_ASSET, QTC_SOL_MINT, SOL_ASSET } from '../src/constants.js';
import { create as createGate, clearAddressCache } from '../src/handlers/gate.js';
import { create as createQuote } from '../src/handlers/quote.js';
import { create as createIntent } from '../src/handlers/intent.js';
import { create as createSubmit } from '../src/handlers/submit.js';
import { create as createStatus } from '../src/handlers/status.js';
import { create as createCopies } from '../src/handlers/copies.js';
import { loadConfig } from '../src/config.js';
import { call } from './fakes.mjs';

const GOOD_QZ = 'qzmHRUGRVeeghHTM3WZaKi8pfT4VWJ7FbAAZQrjRAcn1hYWQp';
const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const cfg = (env = {}) => () => loadConfig({ env });
const jsonRes = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json });

// ---- blake2b / base58 / SS58 --------------------------------------------------------------------
test('blake2b-512 matches node for lengths around the block size', () => {
  for (const n of [0, 1, 7, 64, 127, 128, 129, 255, 256, 257]) {
    const d = randomBytes(n);
    assert.equal(Buffer.from(blake2b(new Uint8Array(d))).toString('hex'), createHash('blake2b512').update(d).digest('hex'), String(n));
  }
});

test('base58 round-trips and matches bs58, leading zeros included', () => {
  for (const b of [new Uint8Array(32), Uint8Array.from([0, 0, 1, 2, 3]), new Uint8Array(randomBytes(64))]) {
    const s = b58encode(b);
    assert.equal(s, bs58.encode(Buffer.from(b)));
    assert.deepEqual(b58decode(s), b);
  }
  assert.equal(b58decode('0OIl'), null);
});

test('Quantus SS58: the known-good address passes and re-encodes; corrupted ones fail with a reason', () => {
  const r = parseQuantusAddress(GOOD_QZ);
  assert.equal(r.ok, true);
  assert.equal(r.account.length, 32);
  assert.equal(quantusAddress(r.account), GOOD_QZ);
  // one character changed: checksum
  const bad = GOOD_QZ.slice(0, 20) + (GOOD_QZ[20] === 'a' ? 'b' : 'a') + GOOD_QZ.slice(21);
  const b = parseQuantusAddress(bad);
  assert.equal(b.ok, false);
  assert.match(b.reason, /checksum|not a Quantus/i);
  assert.equal(parseQuantusAddress(GOOD_QZ.slice(0, -2)).ok, false, 'truncated');
  assert.equal(parseQuantusAddress('').ok, false);
  assert.equal(parseQuantusAddress('0x1234').ok, false);
  // a valid Polkadot (prefix 0) address is refused as another chain
  const dot = b58encode(Uint8Array.from([0, ...new Uint8Array(32), 0, 0]));
  assert.equal(parseQuantusAddress(dot).ok, false);
  assert.ok(DRY_QUANTUS.startsWith('qz'));
  assert.equal(parseQuantusAddress(DRY_QUANTUS).ok, true);
});

// ---- account ids -------------------------------------------------------------------------------
test('the NEAR Intents account of a Phantom key is the lowercase hex of its 32 bytes', () => {
  const kp = Keypair.fromSeed(Buffer.alloc(32, 7));
  const hex = Buffer.from(kp.publicKey.toBytes()).toString('hex');
  assert.equal(accountIdOf(kp.publicKey.toBase58()), hex);
  assert.equal(accountIdOf(kp.publicKey), hex);
  assert.equal(accountIdOf(kp.publicKey.toBytes()), hex);
  assert.match(hex, /^[0-9a-f]{64}$/);
  assert.throws(() => accountIdOf('abc'));
});

// ---- quote body --------------------------------------------------------------------------------
test('the quote body has exactly the 1Click shape', () => {
  const body = buildQuoteBody({ destinationAsset: QTC_ASSET, amount: 123n, signerId: 'ab'.repeat(32), recipient: GOOD_QZ, now: NOW });
  assert.deepEqual(body, {
    dry: false,
    swapType: 'EXACT_INPUT',
    slippageTolerance: 100,
    originAsset: 'nep141:sol.omft.near',
    depositType: 'INTENTS',
    destinationAsset: 'nep141:qtc.omft.near',
    amount: '123',
    refundTo: 'ab'.repeat(32),
    refundType: 'INTENTS',
    recipient: GOOD_QZ,
    recipientType: 'DESTINATION_CHAIN',
    deadline: '2026-12-06T12:30:00.000Z',
    quoteWaitingTimeMs: 3000,
    referral: 'qgate',
  });
});

test('quoteRequest: only three destinations, recipients checked per asset, origin fixed, dry fills the gaps', () => {
  const signerId = 'cd'.repeat(32);
  const sol = Keypair.fromSeed(Buffer.alloc(32, 1)).publicKey.toBase58();
  assert.ok(quoteRequest({ destinationAsset: QTC_ASSET, amount: '100', signerId, recipient: GOOD_QZ }, NOW).body);
  assert.ok(quoteRequest({ destinationAsset: QTC_SOL_ASSET, amount: '100', signerId, recipient: sol }, NOW).body);
  assert.ok(quoteRequest({ destinationAsset: SOL_ASSET, amount: '100', signerId, recipient: sol }, NOW).body);
  assert.match(quoteRequest({ destinationAsset: 'nep141:wrap.near', amount: '1', signerId, recipient: sol }).error, /destination/);
  assert.match(quoteRequest({ destinationAsset: QTC_ASSET, amount: '100', signerId, recipient: sol }).error, /Quantus|account|chain/i, 'a Solana address for Quantus');
  assert.match(quoteRequest({ destinationAsset: QTC_SOL_ASSET, amount: '100', signerId, recipient: GOOD_QZ }).error, /Solana/);
  assert.match(quoteRequest({ destinationAsset: QTC_ASSET, amount: '100', signerId, recipient: GOOD_QZ, originAsset: 'nep141:wrap.near' }).error, /only swaps/);
  for (const amount of ['0', '-5', '1.5', 'abc', '', '1e9', '9'.repeat(40)]) assert.ok(quoteRequest({ destinationAsset: QTC_ASSET, amount, signerId, recipient: GOOD_QZ }).error, amount);
  assert.ok(quoteRequest({ destinationAsset: QTC_ASSET, amount: '100', signerId: 'XYZ', recipient: GOOD_QZ }).error);
  assert.ok(quoteRequest({ destinationAsset: QTC_ASSET, amount: '100', recipient: GOOD_QZ }).error, 'a real quote needs the signer');
  const dry = quoteRequest({ destinationAsset: QTC_ASSET, amount: '100', dry: true }, NOW).body;
  assert.equal(dry.dry, true);
  assert.equal(dry.refundTo, DRY_ACCOUNT);
  assert.equal(dry.recipient, DRY_QUANTUS);
  assert.equal(quoteRequest({ destinationAsset: QTC_SOL_ASSET, amount: '100', dry: true }, NOW).body.recipient, '11111111111111111111111111111111');
  assert.equal(quoteRequest({ destinationAsset: QTC_ASSET, amount: '100', signerId: 'AB'.repeat(32), recipient: GOOD_QZ }).body.refundTo, 'ab'.repeat(32), 'lowercased');
});

// ---- generate / submit ---------------------------------------------------------------------------
test('intentRequest: swap_transfer + raw_ed25519 with a hex signer and a sane deposit address', () => {
  assert.deepEqual(intentRequest({ signerId: 'ab'.repeat(32), depositAddress: 'dep0sitAddr123' }).body, {
    type: 'swap_transfer',
    standard: 'raw_ed25519',
    signerId: 'ab'.repeat(32),
    depositAddress: 'dep0sitAddr123',
  });
  assert.ok(intentRequest({ signerId: 'ab', depositAddress: 'dep0sitAddr123' }).error);
  assert.ok(intentRequest({ signerId: 'ab'.repeat(32), depositAddress: 'a b' }).error);
  assert.ok(intentRequest({ signerId: 'ab'.repeat(32), depositAddress: '<script>' }).error);
});

function signed(kp, payloadObj, { tamper = false } = {}) {
  const payload = JSON.stringify(payloadObj);
  const sig = ed25519.sign(new TextEncoder().encode(payload), kp.secretKey.slice(0, 32));
  return {
    standard: 'raw_ed25519',
    payload: tamper ? payload.replace('}', ',"x":1}') : payload,
    public_key: `ed25519:${bs58.encode(kp.publicKey.toBytes())}`,
    signature: `ed25519:${bs58.encode(Buffer.from(sig))}`,
  };
}

test('submitRequest: raw_ed25519 only, payload passed byte for byte, signer must match the key', () => {
  const kp = Keypair.fromSeed(Buffer.alloc(32, 3));
  const me = accountIdOf(kp.publicKey);
  const sd = signed(kp, { signer_id: me, verifying_contract: 'intents.near', deadline: '2026-12-06T12:30:00Z', nonce: 'n', intents: [] });
  const ok = submitRequest({ signedData: sd });
  assert.deepEqual(ok.body, { type: 'swap_transfer', signedData: sd });
  assert.equal(ok.body.signedData.payload, sd.payload, 'not re-serialized');
  assert.match(submitRequest({ signedData: { ...sd, standard: 'nep413' } }).error, /raw_ed25519/);
  const other = Keypair.fromSeed(Buffer.alloc(32, 4));
  assert.match(submitRequest({ signedData: signed(other, { signer_id: me }) }).error, /not made for this key/);
  assert.match(submitRequest({ signedData: { ...sd, signature: 'ed25519:abc' } }).error, /signature/);
  assert.match(submitRequest({ signedData: { ...sd, public_key: 'secp256k1:abc' } }).error, /public_key/);
  assert.match(submitRequest({ signedData: { ...sd, payload: 'not json' } }).error, /JSON/);
  assert.ok(submitRequest({}).error);
});

// ---- mt_balance_of -------------------------------------------------------------------------------
test('mt_balance_of: args are base64 JSON of the account and the SOL token; the result bytes decode to BigInt', () => {
  const q = balanceQuery('ab'.repeat(32));
  assert.deepEqual({ ...q, args_base64: undefined }, { request_type: 'call_function', finality: 'final', account_id: 'intents.near', method_name: 'mt_balance_of', args_base64: undefined });
  assert.deepEqual(JSON.parse(Buffer.from(q.args_base64, 'base64').toString('utf8')), { account_id: 'ab'.repeat(32), token_id: 'nep141:sol.omft.near' });
  const bytes = [...Buffer.from(JSON.stringify('250000000'))];
  assert.equal(decodeBalance({ result: bytes }), 250_000_000n);
  assert.equal(decodeBalance({ result: [...Buffer.from('"0"')] }), 0n);
  assert.throws(() => decodeBalance({ result: [...Buffer.from('12')] }), /not a number/);
  assert.throws(() => decodeBalance({}), /without a result/);
});

test('NEAR client: the first RPC, then the fallback; a broken answer is not a zero balance', async () => {
  const urls = [];
  const near = makeNear({
    fetchImpl: async (url, init) => {
      urls.push(url);
      const body = JSON.parse(init.body);
      assert.equal(body.method, 'query');
      assert.equal(body.params.method_name, 'mt_balance_of');
      if (url.includes('rpc.mainnet.near.org')) return jsonRes(429, { error: 'rate limited' });
      return jsonRes(200, { jsonrpc: '2.0', id: 'qgate', result: { result: [...Buffer.from('"77"')], logs: [] } });
    },
  });
  assert.equal(await near.intentsBalance('ab'.repeat(32)), 77n);
  assert.deepEqual(urls, ['https://rpc.mainnet.near.org', 'https://free.rpc.fastnear.com']);
  const down = makeNear({ fetchImpl: async () => jsonRes(500, {}) });
  await assert.rejects(down.intentsBalance('ab'.repeat(32)), /NEAR RPC/);
});

test('bridge client: deposit_address and recent_deposits for sol:mainnet, no Origin header, a 403 explained', async () => {
  const seen = [];
  const dep = Keypair.fromSeed(Buffer.alloc(32, 9)).publicKey.toBase58();
  const bridge = makeBridge({
    fetchImpl: async (url, init) => {
      seen.push({ url, init, body: JSON.parse(init.body) });
      const b = JSON.parse(init.body);
      if (b.method === 'deposit_address') return jsonRes(200, { jsonrpc: '2.0', id: 'dontcare', result: { address: dep, chain: 'sol:mainnet' } });
      return jsonRes(200, { jsonrpc: '2.0', id: 'dontcare', result: { deposits: [{ tx_hash: 'h1', chain: 'sol:mainnet', defuse_asset_identifier: 'sol:mainnet:native', decimals: 9, amount: 100000000, account_id: 'x', address: dep, status: 'COMPLETED' }] } });
    },
  });
  assert.equal(await bridge.depositAddress('ab'.repeat(32)), dep);
  assert.deepEqual(await bridge.recentDeposits('ab'.repeat(32)), [{ tx_hash: 'h1', asset: 'sol:mainnet:native', amount: '100000000', decimals: 9, status: 'COMPLETED' }]);
  assert.equal(seen[0].url, 'https://bridge.chaindefuser.com/rpc');
  assert.deepEqual(seen[0].body, { jsonrpc: '2.0', id: 'dontcare', method: 'deposit_address', params: [{ account_id: 'ab'.repeat(32), chain: 'sol:mainnet' }] });
  assert.equal(seen[1].body.method, 'recent_deposits');
  for (const s of seen) {
    assert.ok(!Object.keys(s.init.headers).some((h) => h.toLowerCase() === 'origin'));
    assert.match(s.init.headers['User-Agent'], /Mozilla/);
  }
  const refused = makeBridge({ fetchImpl: async () => jsonRes(403, null) });
  await assert.rejects(refused.depositAddress('ab'.repeat(32)), /403/);
});

// ---- 1Click client -------------------------------------------------------------------------------
test('1Click client: one retry on "Failed to receive response within timeout"; the JWT only goes in Authorization', async () => {
  let n = 0;
  const auth = [];
  const oc = makeOneClick({
    jwt: 'jwt-secret-value',
    sleep: async () => {},
    fetchImpl: async (url, init) => {
      auth.push(init.headers.Authorization);
      n += 1;
      if (n === 1) return jsonRes(500, { message: 'Failed to receive response within timeout' });
      return jsonRes(201, { quote: { amountOut: '5', depositAddress: 'dep0sit000' }, quoteRequest: { dry: false }, correlationId: 'c1' });
    },
  });
  const r = await oc.quote({ dry: false });
  assert.equal(r.ok, true);
  assert.equal(n, 2);
  assert.deepEqual(auth, ['Bearer jwt-secret-value', 'Bearer jwt-secret-value']);
  let m = 0;
  const no = makeOneClick({ sleep: async () => {}, fetchImpl: async (url, init) => { m += 1; assert.equal(init.headers.Authorization, undefined); return jsonRes(400, { message: 'amount is too low' }); } });
  const bad = await no.quote({});
  assert.deepEqual([bad.ok, bad.status, bad.error, m], [false, 400, 'amount is too low', 1], 'a 400 is not retried');
});

// ---- the load transaction ------------------------------------------------------------------------
test('the load transaction: SOL to the deposit address, floor(0.5%) to the fee wallet, the qgate:fees memo', () => {
  const owner = Keypair.fromSeed(Buffer.alloc(32, 1)).publicKey.toBase58();
  const dep = Keypair.fromSeed(Buffer.alloc(32, 2)).publicKey.toBase58();
  const fee = Keypair.fromSeed(Buffer.alloc(32, 3)).publicKey.toBase58();
  const bh = bs58.encode(Buffer.alloc(32, 5));
  const { tx, feeLamports, totalLamports } = buildDepositTx({ owner, depositAddress: dep, feeWallet: fee, lamports: 123_456_789n, feeBps: 50, blockhash: bh });
  assert.equal(feeLamports, 617_283n, 'floor(123456789 * 50 / 10000)');
  assert.equal(totalLamports, 123_456_789n + 617_283n);
  assert.ok(tx instanceof VersionedTransaction);
  const back = VersionedTransaction.deserialize(tx.serialize());
  const keys = back.message.staticAccountKeys.map((k) => k.toBase58());
  assert.equal(keys[0], owner, 'the owner pays');
  assert.equal(back.message.header.numRequiredSignatures, 1);
  const ixs = back.message.compiledInstructions;
  assert.equal(ixs.length, 3);
  const prog = (i) => keys[ixs[i].programIdIndex];
  assert.equal(prog(0), SystemProgram.programId.toBase58());
  assert.equal(prog(1), SystemProgram.programId.toBase58());
  assert.equal(prog(2), MEMO_PROGRAM);
  const lamportsOfIx = (i) => Buffer.from(ixs[i].data).readBigUInt64LE(4);
  assert.equal(keys[ixs[0].accountKeyIndexes[1]], dep);
  assert.equal(lamportsOfIx(0), 123_456_789n);
  assert.equal(keys[ixs[1].accountKeyIndexes[1]], fee);
  assert.equal(lamportsOfIx(1), 617_283n);
  assert.equal(Buffer.from(ixs[2].data).toString('utf8'), 'qgate:fees');
  assert.equal(feeOf(199n, 50), 0n, 'rounds down');
  assert.equal(feeOf(50_000_000n, 50), 250_000n);
  // no fee wallet: two instructions
  assert.equal(buildDepositTx({ owner, depositAddress: dep, feeWallet: null, lamports: 1000n, feeBps: 50, blockhash: bh }).tx.message.compiledInstructions.length, 2);
  assert.throws(() => buildDepositTx({ owner, depositAddress: owner, feeWallet: fee, lamports: 1000n, feeBps: 50, blockhash: bh }));
  assert.throws(() => buildDepositTx({ owner, depositAddress: dep, feeWallet: fee, lamports: 0n, feeBps: 50, blockhash: bh }));
});

test('SOL text to lamports', () => {
  assert.equal(lamportsOf('0.05'), 50_000_000n);
  assert.equal(lamportsOf('1'), 1_000_000_000n);
  assert.equal(lamportsOf('2,5'), 2_500_000_000n);
  assert.equal(lamportsOf('.1'), 100_000_000n);
  assert.equal(lamportsOf('0.0000000001'), null, 'more than 9 decimals');
  for (const t of ['', '.', 'abc', '-1', '1e3']) assert.equal(lamportsOf(t), null, t);
});

// ---- status ---------------------------------------------------------------------------------------
test('status mapping covers every 1Click status and carries the destination hashes', () => {
  const phases = Object.fromEntries(['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'PROCESSING', 'SUCCESS', 'INCOMPLETE_DEPOSIT', 'REFUNDED', 'FAILED'].map((s) => [s, mapStatus({ status: s }).phase]));
  assert.deepEqual(phases, { PENDING_DEPOSIT: 'waiting', KNOWN_DEPOSIT_TX: 'processing', PROCESSING: 'processing', SUCCESS: 'done', INCOMPLETE_DEPOSIT: 'failed', REFUNDED: 'refunded', FAILED: 'failed' });
  const s = mapStatus({ status: 'SUCCESS', updatedAt: 't', swapDetails: { amountInFormatted: '0.1', amountOutFormatted: '12.5', destinationChainTxHashes: [{ hash: 'abc', explorerUrl: '' }, 'def', { nope: 1 }], nearTxHashes: ['n1'] } });
  assert.equal(s.final, true);
  assert.equal(s.amount_out, '12.5');
  assert.deepEqual(s.destination_txs, [{ hash: 'abc', explorerUrl: null }, { hash: 'def', explorerUrl: null }]);
  assert.equal(mapStatus({ status: 'SOMETHING_NEW' }).final, false);
  assert.equal(mapStatus(null).status, 'UNKNOWN');
});

// ---- copies ---------------------------------------------------------------------------------------
test('copies: QTC / Quantus names count, the real Bn9o… is never a copy, deduped and sorted by mcap', () => {
  const rows = [
    { id: QTC_SOL_MINT, name: 'Quantus', symbol: 'QTC', mcap: 9e9 },
    { id: 'm1', name: 'Quantus Token', symbol: 'QTC', mcap: 1000, holderCount: 50, icon: 'https://x/i.png' },
    { id: 'm2', name: 'qtc on sol', symbol: 'QTCSOL', mcap: 5000 },
    { id: 'm3', name: 'Quantum Cat', symbol: 'QCAT', mcap: 7000 },
    { id: 'm1', name: 'Quantus Token', symbol: 'QTC', mcap: 1000 },
    { id: 'm4', name: 'Real QTC', symbol: 'RQTC', mcap: null, icon: 'javascript:alert(1)' },
    { id: 'mine', name: 'QTC gate', symbol: 'QTC' },
  ];
  const out = filterCopies(rows, ['mine']);
  assert.deepEqual(out.map((c) => c.mint), ['m2', 'm1', 'm4'], 'biggest first, the unknown cap last');
  assert.deepEqual(out[1], { name: 'Quantus Token', symbol: 'QTC', mint: 'm1', mcap: 1000, holderCount: 50, icon: 'https://x/i.png' });
  assert.equal(out[2].icon, null, 'only https icons');
  assert.ok(!out.some((c) => c.mint === QTC_SOL_MINT));
});

test('copies: two Jupiter searches one after the other with a 1.8 s gap; one failing still answers', async () => {
  const urls = [];
  const gaps = [];
  const r = await findCopies({
    base: 'https://lite-api.jup.ag',
    sleep: async (ms) => gaps.push(ms),
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.includes('Quantus')) return jsonRes(429, {});
      return jsonRes(200, [{ id: 'm9', name: 'QTC', symbol: 'QTC', mcap: 1 }]);
    },
  });
  assert.deepEqual(urls, ['https://lite-api.jup.ag/tokens/v2/search?query=QTC', 'https://lite-api.jup.ag/tokens/v2/search?query=Quantus']);
  assert.deepEqual(gaps, [1800]);
  assert.equal(r.ok, true);
  assert.equal(r.copies.length, 1);
  const none = await findCopies({ base: 'https://lite-api.jup.ag', sleep: async () => {}, fetchImpl: async () => jsonRes(500, {}) });
  assert.equal(none.ok, false);
});

// ---- hosts ----------------------------------------------------------------------------------------
test('outbound allowlist: exactly 1Click, the bridge, two NEAR RPCs, Jupiter and Helius', async () => {
  for (const u of ['https://1click.chaindefuser.com/v0/quote', 'https://bridge.chaindefuser.com/rpc', 'https://rpc.mainnet.near.org', 'https://free.rpc.fastnear.com', 'https://lite-api.jup.ag/x', 'https://api.jup.ag/x', 'https://mainnet.helius-rpc.com/?api-key=k']) assert.ok(hostAllowed(u), u);
  for (const u of ['http://1click.chaindefuser.com', 'https://evil.com', 'https://1click.chaindefuser.com.evil.com', 'https://solana-rpc.publicnode.com', 'https://rpc.mainnet.near.org:8443', 'not a url']) assert.ok(!hostAllowed(u), u);
  let hit = 0;
  const f = guard(async () => { hit += 1; return jsonRes(200, {}); });
  await assert.rejects(f('https://evil.com/x'), /not allowed/);
  await f('https://api.jup.ag/x');
  assert.equal(hit, 1);
});

// ---- handlers -------------------------------------------------------------------------------------
const fakeOneClick = (over = {}) => {
  const calls = [];
  return {
    calls,
    make: () => ({
      async quote(body) { calls.push(['quote', body]); return over.quote ? over.quote(body) : { ok: true, json: { quote: { amountOut: '1000', amountOutFormatted: '0.000000001', depositAddress: body.dry ? undefined : 'dep0sit0001', timeEstimate: 67 }, quoteRequest: body, correlationId: 'c' } }; },
      async generateIntent(body) { calls.push(['intent', body]); return over.intent ? over.intent(body) : { ok: true, intent: { standard: 'raw_ed25519', payload: '{"signer_id":"x"}' }, correlationId: 'c' }; },
      async submitIntent(body) { calls.push(['submit', body]); return { ok: true, intentHash: 'ih', correlationId: 'c' }; },
      async status(dep) { calls.push(['status', dep]); return over.status ? over.status(dep) : { ok: true, json: { status: 'PROCESSING' } }; },
    }),
  };
};

test('quote handler: validates before calling 1Click; 1Click failures are clean 422/502 answers', async () => {
  const oc = fakeOneClick();
  const h = createQuote({ cfg: cfg(), oneClick: oc.make, now: () => NOW });
  const dry = await call(h, { method: 'POST', url: '/api/quote', body: { destinationAsset: QTC_ASSET, amount: '100000000', dry: true } });
  assert.equal(dry.statusCode, 200);
  assert.equal(dry.json.amount_out, '1000');
  assert.equal(dry.json.time_estimate, 67);
  assert.equal(oc.calls[0][1].dry, true);
  const bad = await call(h, { method: 'POST', url: '/api/quote', body: { destinationAsset: 'nep141:usdt.tether-token.near', amount: '1', dry: true } });
  assert.equal(bad.statusCode, 400);
  assert.equal(oc.calls.length, 1, 'refused input never reaches 1Click');
  assert.equal((await call(h, { method: 'POST', url: '/api/quote', body: 'nope' })).statusCode, 400);
  assert.equal((await call(h, { method: 'GET', url: '/api/quote' })).statusCode, 405);
  const down = createQuote({ cfg: cfg(), oneClick: fakeOneClick({ quote: () => ({ ok: false, status: 500, error: 'Failed to receive response within timeout' }) }).make });
  const d = await call(down, { method: 'POST', url: '/api/quote', body: { destinationAsset: QTC_ASSET, amount: '100000000', dry: true } });
  assert.equal(d.statusCode, 502);
  assert.match(d.json.message, /1Click/);
  const low = createQuote({ cfg: cfg(), oneClick: fakeOneClick({ quote: () => ({ ok: false, status: 400, error: 'Amount is too low' }) }).make });
  assert.equal((await call(low, { method: 'POST', url: '/api/quote', body: { destinationAsset: QTC_ASSET, amount: '1', dry: true } })).statusCode, 422);
});

test('intent, submit and status handlers: only valid requests go through', async () => {
  const oc = fakeOneClick();
  const ih = createIntent({ cfg: cfg(), oneClick: oc.make });
  const ok = await call(ih, { method: 'POST', url: '/api/intent', body: { signerId: 'ab'.repeat(32), depositAddress: 'dep0sit0001' } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json.intent.payload, '{"signer_id":"x"}');
  assert.deepEqual(oc.calls[0][1], { type: 'swap_transfer', standard: 'raw_ed25519', signerId: 'ab'.repeat(32), depositAddress: 'dep0sit0001' });
  assert.equal((await call(ih, { method: 'POST', url: '/api/intent', body: { signerId: 'nope', depositAddress: 'dep0sit0001' } })).statusCode, 400);

  const sh = createSubmit({ cfg: cfg(), oneClick: oc.make });
  const kp = Keypair.fromSeed(Buffer.alloc(32, 8));
  const sd = signed(kp, { signer_id: accountIdOf(kp.publicKey), intents: [] });
  const s = await call(sh, { method: 'POST', url: '/api/submit', body: { signedData: sd } });
  assert.equal(s.statusCode, 200);
  assert.equal(s.json.intentHash, 'ih');
  const wrong = await call(sh, { method: 'POST', url: '/api/submit', body: { signedData: signed(kp, { signer_id: 'ab'.repeat(32) }) } });
  assert.equal(wrong.statusCode, 400);
  assert.equal(oc.calls.filter((c) => c[0] === 'submit').length, 1);

  const st = createStatus({ cfg: cfg(), oneClick: oc.make });
  const r = await call(st, { method: 'GET', url: '/api/status?depositAddress=dep0sit0001' });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json.phase, 'processing');
  assert.equal((await call(st, { method: 'GET', url: '/api/status?depositAddress=' })).statusCode, 400);
  const gone = createStatus({ cfg: cfg(), oneClick: fakeOneClick({ status: () => ({ ok: false, status: 404, error: 'not found' }) }).make });
  assert.equal((await call(gone, { method: 'GET', url: '/api/status?depositAddress=dep0sit0001' })).statusCode, 404);
});

test('gate handler: deposit address + balance + deposits; partial answers name what failed; bad account is 400', async () => {
  clearAddressCache();
  const dep = Keypair.fromSeed(Buffer.alloc(32, 9)).publicKey.toBase58();
  let bridgeCalls = 0;
  const bridge = () => ({ depositAddress: async () => { bridgeCalls += 1; return dep; }, recentDeposits: async () => [{ tx_hash: 't', amount: '1', status: 'COMPLETED' }] });
  const near = () => ({ intentsBalance: async (a, t) => { assert.equal(t, SOL_ASSET); return 250_000_000n; } });
  const h = createGate({ cfg: cfg(), bridge, near });
  const acct = 'AB'.repeat(32);
  const r = await call(h, { method: 'GET', url: `/api/gate?account=${acct}` });
  assert.equal(r.statusCode, 200);
  assert.deepEqual([r.json.deposit_address, r.json.balance, r.json.account], [dep, '250000000', 'ab'.repeat(32)]);
  await call(h, { method: 'GET', url: `/api/gate?account=${acct}` });
  assert.equal(bridgeCalls, 1, 'the deposit address is cached');
  assert.equal((await call(h, { method: 'GET', url: '/api/gate?account=xyz' })).statusCode, 400);

  clearAddressCache();
  const nearDown = createGate({ cfg: cfg(), bridge, near: () => ({ intentsBalance: async () => { throw new Error('NEAR RPC answered 503'); } }) });
  const p = await call(nearDown, { method: 'GET', url: `/api/gate?account=${acct}` });
  assert.equal(p.statusCode, 200);
  assert.equal(p.json.balance, null, 'unknown, not zero');
  assert.match(p.json.errors.balance, /NEAR/);

  clearAddressCache();
  const allDown = createGate({ cfg: cfg(), bridge: () => ({ depositAddress: async () => { throw new Error('the bridge refused the request (403)'); }, recentDeposits: async () => { throw new Error('x'); } }), near: () => ({ intentsBalance: async () => { throw new Error('y'); } }) });
  const d = await call(allDown, { method: 'GET', url: `/api/gate?account=${acct}` });
  assert.equal(d.statusCode, 502);
  assert.match(d.json.message, /bridge/);
});

test('copies handler: cached 10 minutes, 502 when Jupiter is down', async () => {
  const h = createCopies({ cfg: cfg(), sleep: async () => {}, fetchImpl: async () => jsonRes(200, [{ id: 'c1', name: 'QTC', symbol: 'QTC', mcap: 10 }]) });
  const r = await call(h, { method: 'GET', url: '/api/copies' });
  assert.equal(r.statusCode, 200);
  assert.match(r.headers['cache-control'], /s-maxage=600/);
  assert.equal(r.json.copies[0].mint, 'c1');
  assert.equal(r.json.real.mint, QTC_SOL_MINT);
  const down = createCopies({ cfg: cfg(), sleep: async () => {}, fetchImpl: async () => jsonRes(503, {}) });
  assert.equal((await call(down, { method: 'GET', url: '/api/copies' })).statusCode, 502);
});
