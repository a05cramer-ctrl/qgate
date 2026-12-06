// Every number QUANTUM GATE runs on, in one place. Lamports and token units are BigInt.

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';

// ---- fees ------------------------------------------------------------------------------------
export const FEES_LABEL = 'qgate:fees'; // fee wallet = ed25519 from sha256(MASTER_SEED || label)
export const FEE_BPS = 50; // 0.5% of the SOL loaded into a gate, paid in SOL in the same transaction
export const FEE_MEMO = 'qgate:fees';
export const MIN_GATE_LAMPORTS = 50_000_000n; // 0.05 SOL: the smallest load the gate takes

// ---- the crank -------------------------------------------------------------------------------
export const CRANK_CRON = '17 * * * *';
export const CRANK_BUDGET_MS = 50_000; // vercel.json gives the crank 60 s
export const FEE_RESERVE_LAMPORTS = 10_000_000n; // 0.01 SOL always stays in the fee wallet
export const MIN_BUY_LAMPORTS = 1_000_000n; // buy $QGATE only with at least 0.001 SOL above the reserve
export const MIN_PAY_LAMPORTS = 200_000n; // the fee wallet needs this much to pay for any transaction
export const MIN_SELL_USD = 1; // a token fee is sold to SOL once it is worth more than $1
export const MAX_SELLS_PER_RUN = 6;
export const CLOSES_PER_TX = 8;
export const TX_WAIT_MS = 20_000;
export const SLIPPAGE_BPS = 300;
export const MAX_SWAP_PRIORITY_LAMPORTS = 100_000;
export const PRIORITY_MICROLAMPORTS = 20_000;

// ---- stats -----------------------------------------------------------------------------------
export const STATS_CACHE_MS = 60_000;
export const HISTORY_PAGE = 1_000;
export const HISTORY_MAX_NEW_TX = 600; // transactions of the fee wallet parsed per refresh (the rest next time)
export const TX_PER_BATCH = 50;
export const PRICE_IDS_PER_CALL = 50;

// ---- the RPC proxy ---------------------------------------------------------------------------
export const RPC_MAX_BATCH = 20;
export const RPC_MAX_BODY = 64 * 1024;
export const RPC_RATE_WINDOW_MS = 60_000;
export const RPC_RATE_MAX = 300; // JSON-RPC calls per IP per minute (a batch counts each call)
export const RPC_MAX_KEYS = 100; // getMultipleAccounts

export const JUP_BASE = 'https://lite-api.jup.ag'; // keyless
export const JUP_KEYED_BASE = 'https://api.jup.ag'; // with JUP_API_KEY

// ---- the gate: NEAR Intents (1Click + the POA bridge) ------------------------------------------
export const ONECLICK_BASE = 'https://1click.chaindefuser.com';
export const BRIDGE_RPC = 'https://bridge.chaindefuser.com/rpc';
export const NEAR_RPCS = ['https://rpc.mainnet.near.org', 'https://free.rpc.fastnear.com'];
export const INTENTS_CONTRACT = 'intents.near';
export const BRIDGE_CHAIN = 'sol:mainnet';
export const USER_AGENT = 'Mozilla/5.0 (compatible; qgate/1.0)';
export const REFERRAL = 'qgate';
export const SLIPPAGE_TOLERANCE = 100; // 1%
export const DEADLINE_MS = 30 * 60_000;
export const QUOTE_WAIT_MS = 3_000;
export const ONECLICK_TIMEOUT_MS = 28_000; // a quote can take ~25 s; one retry fits in 60 s
export const MAX_AMOUNT = 10n ** 15n; // 1,000,000 SOL: anything larger is a typo or an attack

// the SOL that sits in a user's NEAR Intents account after a deposit (9 decimals, like lamports)
export const SOL_ASSET = 'nep141:sol.omft.near';
// the real QTC on Quantus (12 decimals)
export const QTC_ASSET = 'nep141:qtc.omft.near';
// the NEAR-Intents-issued SPL of the real QTC on Solana (9 decimals)
export const QTC_SOL_MINT = 'Bn9oW3GVKQdgNJG5w5P53dbuZfUtAehwFAniZYry68T8';
export const QTC_SOL_ASSET = `1cs_v1:sol:spl:${QTC_SOL_MINT}`;
export const DESTINATIONS = {
  [QTC_ASSET]: { key: 'quantus', label: 'QTC on Quantus', decimals: 12, recipient: 'quantus', eta_s: 67 },
  [QTC_SOL_ASSET]: { key: 'solana', label: 'QTC on Solana', decimals: 9, recipient: 'solana', eta_s: 9 },
  [SOL_ASSET]: { key: 'back', label: 'SOL back to Phantom', decimals: 9, recipient: 'solana', eta_s: 20 },
};
export const QUANTUS_SS58_PREFIX = 189;

// ---- the copies -------------------------------------------------------------------------------
export const COPY_TERMS = ['QTC', 'Quantus'];
export const COPY_GAP_MS = 1_800;
export const COPY_RE = /\bqtc\b|quantus/i;
export const COPIES_MAX = 24;

// ---- outbound hosts: nothing else is ever fetched ------------------------------------------------
export const ALLOWED_HOSTS = [
  '1click.chaindefuser.com',
  'bridge.chaindefuser.com',
  'rpc.mainnet.near.org',
  'free.rpc.fastnear.com',
  'lite-api.jup.ag',
  'api.jup.ag',
  'mainnet.helius-rpc.com',
];
