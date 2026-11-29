import { PublicKey, clusterApiUrl } from "@solana/web3.js";

// Your deployed Paystud program on devnet.
export const PROGRAM_ID = new PublicKey("DsfJSf1GFf1v2M2oxYYFRcLtNoKTFkRcnhT8vwtQPa1v");

export const RPC_URL = import.meta.env.VITE_RPC_URL || clusterApiUrl("devnet");

// The token sessions are priced in. Defaults to devnet USDC.
export const PAYMENT_MINT = new PublicKey(
  import.meta.env.VITE_PAYMENT_MINT || "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"
);
export const TOKEN_DECIMALS = Number(import.meta.env.VITE_TOKEN_DECIMALS || 6);
export const TOKEN_SYMBOL = import.meta.env.VITE_TOKEN_SYMBOL || "USDC";

// Windows enforced by the program (seconds). Keep in sync with lib.rs.
export const NO_SHOW_WINDOW = 24 * 60 * 60;
export const REVIEW_WINDOW = 72 * 60 * 60;

export const txUrl = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const paystudTxPath = (sig) => `/Paystud-Explorer/${encodeURIComponent(sig)}`;
export const addrUrl = (a) => `https://explorer.solana.com/address/${a}?cluster=devnet`;
export const short = (a) => { const s = a.toString(); return `${s.slice(0, 4)}…${s.slice(-4)}`; };
export const toUnits = (ui) => Math.round(Number(ui) * 10 ** TOKEN_DECIMALS);
export const fromUnits = (n) => Number(n) / 10 ** TOKEN_DECIMALS;
