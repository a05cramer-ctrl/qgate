// The "load the gate" transaction: the SOL to the user's own NEAR Intents deposit address on
// Solana, the 0.5% fee to the fee wallet, and a memo that marks it. Pure: no network.

import { PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { FEE_MEMO } from './constants.js';

export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';

/** floor(lamports * bps / 10_000). */
export const feeOf = (lamports, bps) => (BigInt(lamports) * BigInt(bps)) / 10_000n;

/** SOL text ("0.25") -> lamports (BigInt), or null. At most 9 decimals. */
export function lamportsOf(text) {
  const s = String(text || '').trim().replace(',', '.');
  if (!/^\d{0,9}(\.\d{0,9})?$/.test(s) || s === '' || s === '.') return null;
  const [w, f = ''] = s.split('.');
  return BigInt(w || '0') * 1_000_000_000n + BigInt((f + '000000000').slice(0, 9));
}

/**
 * -> { tx (VersionedTransaction, unsigned), feeLamports, totalLamports }.
 * owner pays; `lamports` go to depositAddress; the fee (if any) goes to feeWallet.
 */
export function buildDepositTx({ owner, depositAddress, feeWallet, lamports, feeBps, blockhash }) {
  const from = new PublicKey(owner);
  const amount = BigInt(lamports);
  if (amount <= 0n) throw new Error('nothing to send');
  const to = new PublicKey(depositAddress);
  if (to.equals(from)) throw new Error('the deposit address cannot be your own wallet');
  const feeLamports = feeWallet && feeBps > 0 ? feeOf(amount, feeBps) : 0n;
  const ixs = [SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports: amount })];
  if (feeLamports > 0n) ixs.push(SystemProgram.transfer({ fromPubkey: from, toPubkey: new PublicKey(feeWallet), lamports: feeLamports }));
  ixs.push(new TransactionInstruction({ programId: new PublicKey(MEMO_PROGRAM), keys: [], data: new TextEncoder().encode(FEE_MEMO) }));
  const msg = new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
  return { tx: new VersionedTransaction(msg), feeLamports, totalLamports: amount + feeLamports };
}
