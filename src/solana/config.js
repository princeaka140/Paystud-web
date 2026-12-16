import { PublicKey, clusterApiUrl } from "@solana/web3.js";
import { devnetToken } from "../../shared/studyPayment.js";

// Your deployed Paystud program on devnet.
export const PROGRAM_ID = new PublicKey("DsfJSf1GFf1v2M2oxYYFRcLtNoKTFkRcnhT8vwtQPa1v");

export const RPC_URL = import.meta.env?.VITE_RPC_URL || clusterApiUrl("devnet");

// The token sessions are priced in. Defaults to devnet USDC.
const token = devnetToken(import.meta.env || {});
export const PAYMENT_MINT = new PublicKey(token.mint);
export const TOKEN_DECIMALS = token.decimals;
export const TOKEN_SYMBOL = token.symbol;

// Windows enforced by the program (seconds). Keep in sync with lib.rs.
export const NO_SHOW_WINDOW = 24 * 60 * 60;
export const REVIEW_WINDOW = 72 * 60 * 60;

export const txUrl = (sig) => paystudTxPath(sig);
export const paystudTxPath = (sig) => `/Paystud-Explorer/${encodeURIComponent(sig)}`;
export const paystudAddrPath = (address) => `/Paystud-Explorer/address/${encodeURIComponent(address)}`;
export const addrUrl = (address) => paystudAddrPath(address);
export const short = (a) => { const s = a.toString(); return `${s.slice(0, 4)}…${s.slice(-4)}`; };
export const toUnits = (ui) => Math.round(Number(ui) * 10 ** TOKEN_DECIMALS);
export const fromUnits = (n) => Number(n) / 10 ** TOKEN_DECIMALS;
