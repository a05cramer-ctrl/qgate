// Quantus addresses: SS58 with network prefix 189 (they start with "qz"), a 32-byte account and
// a 2-byte checksum = blake2b-512("SS58PRE" || prefix || account)[0..2].

import { b58decode, b58encode } from './base58.js';
import { blake2b } from './blake2b.js';
import { QUANTUS_SS58_PREFIX } from './constants.js';

const PRE = new TextEncoder().encode('SS58PRE');

function prefixBytes(ident) {
  if (ident < 64) return Uint8Array.of(ident);
  return Uint8Array.of(((ident & 0xfc) >> 2) | 0x40, (ident >> 8) | ((ident & 0x03) << 6));
}

function checksum(body) {
  const data = new Uint8Array(PRE.length + body.length);
  data.set(PRE);
  data.set(body, PRE.length);
  return blake2b(data, 64).subarray(0, 2);
}

/** { ok: true, account (Uint8Array 32) } or { ok: false, reason }. */
export function parseQuantusAddress(text) {
  const s = typeof text === 'string' ? text.trim() : '';
  if (!s) return { ok: false, reason: 'Paste a Quantus address.' };
  const raw = b58decode(s);
  if (!raw) return { ok: false, reason: 'That is not a Quantus address (bad characters).' };
  if (raw.length !== 36 || (raw[0] & 0x40) === 0) return { ok: false, reason: 'That is not a Quantus account address.' };
  const lower = ((raw[0] << 2) | (raw[1] >> 6)) & 0xff;
  const ident = lower | ((raw[1] & 0x3f) << 8);
  if (ident !== QUANTUS_SS58_PREFIX) return { ok: false, reason: 'That address is for another chain, not Quantus (Quantus addresses start with "qz").' };
  const body = raw.subarray(0, 34);
  const sum = checksum(body);
  if (sum[0] !== raw[34] || sum[1] !== raw[35]) return { ok: false, reason: 'Checksum does not match: a character is wrong.' };
  return { ok: true, account: raw.slice(2, 34) };
}

export const isQuantusAddress = (text) => parseQuantusAddress(text).ok;

/** The SS58 (prefix 189) address of a 32-byte account. */
export function quantusAddress(account) {
  if (!(account instanceof Uint8Array) || account.length !== 32) throw new Error('account must be 32 bytes');
  const p = prefixBytes(QUANTUS_SS58_PREFIX);
  const body = new Uint8Array(p.length + 32);
  body.set(p);
  body.set(account, p.length);
  const sum = checksum(body);
  const full = new Uint8Array(body.length + 2);
  full.set(body);
  full.set(sum, body.length);
  return b58encode(full);
}
