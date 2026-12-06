// GET /api/gate?account=<hex> : the user's gate: their personal NEAR Intents deposit address on
// Solana (POA bridge), the SOL already inside (mt_balance_of on intents.near) and recent deposits.
// The bridge refuses browsers, so it is only ever called from here.

import { loadConfig } from '../config.js';
import { allow, query, send } from '../http.js';
import { HEX64, makeBridge, makeNear } from '../intents.js';
import { brief } from '../util.js';
import { SOL_ASSET } from '../constants.js';

const addressCache = new Map(); // account -> deposit address (it never changes)

export function create({ cfg = loadConfig, bridge = () => makeBridge(), near = () => makeNear() } = {}) {
  return async function gate(req, res) {
    if (!allow(req, res, ['GET'])) return;
    const account = query(req, 'account').toLowerCase();
    if (!HEX64.test(account)) return send(res, 400, { ok: false, error: 'bad_account', message: 'account must be the 64-character hex of your Phantom public key.' });
    try {
      const c = cfg();
      const b = bridge(c);
      const n = near(c);
      const secrets = [c.oneClickJwt, c.rpcUrl].filter(Boolean);
      const errors = {};
      const part = (name, p) =>
        p.catch((err) => {
          errors[name] = brief(err, secrets);
          return null;
        });
      const cachedAddr = addressCache.get(account);
      const [address, balance, deposits] = await Promise.all([
        cachedAddr ? Promise.resolve(cachedAddr) : part('deposit_address', b.depositAddress(account)),
        part('balance', n.intentsBalance(account, SOL_ASSET)),
        part('recent_deposits', b.recentDeposits(account)),
      ]);
      if (address && addressCache.size < 50_000) addressCache.set(account, address);
      const out = {
        ok: !!address || balance !== null,
        account,
        deposit_address: address || null,
        balance: balance === null ? null : balance.toString(),
        balance_asset: SOL_ASSET,
        recent_deposits: deposits || [],
      };
      if (Object.keys(errors).length) out.errors = errors;
      if (!out.ok) return send(res, 502, { ...out, error: 'upstream', message: 'The NEAR Intents bridge did not answer. Try again in a moment.' });
      return send(res, 200, out);
    } catch {
      return send(res, 500, { ok: false, error: 'internal', message: 'The gate could not be read right now.' });
    }
  };
}

export const clearAddressCache = () => addressCache.clear();
export default create();
