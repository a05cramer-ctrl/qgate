// Configuration: everything comes from the environment. No key, seed or secret lives in a file.

import { CRANK_BUDGET_MS, JUP_BASE, JUP_KEYED_BASE } from './constants.js';

const BASE58_32 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const env = (e, k) => {
  const v = e[k];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
};

const heliusUrl = (key) => `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(key)}`;

export function loadConfig({ env: e = process.env } = {}) {
  const heliusKey = env(e, 'HELIUS_API_KEY');
  const mint = env(e, 'QGATE_MINT');
  const jupApiKey = env(e, 'JUP_API_KEY');
  return {
    rpcUrl: heliusKey ? heliusUrl(heliusKey) : null,
    rpcConfigured: !!heliusKey,
    seed: env(e, 'MASTER_SEED'),
    cronSecret: env(e, 'CRON_SECRET'),
    mint: mint && BASE58_32.test(mint) ? mint : null,
    jupBase: jupApiKey ? JUP_KEYED_BASE : JUP_BASE,
    jupApiKey,
    oneClickJwt: env(e, 'ONECLICK_JWT'),
    budgetMs: CRANK_BUDGET_MS,
  };
}

/** Values that must never show up in an answer or a log line. */
export const secretsOf = (cfg) => [cfg.seed, cfg.cronSecret, cfg.rpcUrl, cfg.jupApiKey, cfg.oneClickJwt].filter(Boolean);
