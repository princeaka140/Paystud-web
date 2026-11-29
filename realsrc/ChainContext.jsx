import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useAnchorWallet, useConnection } from "@solana/wallet-adapter-react";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getProgram, fetchOffers, fetchProfiles } from "./solana/program.js";
import { PAYMENT_MINT, fromUnits } from "./solana/config.js";

const ChainContext = createContext(null);
export const useChain = () => useContext(ChainContext);
export const nowSec = () => Math.floor(Date.now() / 1000);

// Turn wallet/program errors into something a student can read.
function friendly(e) {
  const msg = e?.error?.errorMessage || e?.message || String(e);
  if (/User rejected|rejected the request/i.test(msg)) return "You cancelled the request in your wallet.";
  if (/insufficient lamports|0x1\b|debit an account/i.test(msg)) return "Not enough devnet SOL for fees. Get some from faucet.solana.com.";
  return msg.length > 220 ? msg.slice(0, 220) + "…" : msg;
}

export function ChainProvider({ children }) {
  const { connection } = useConnection();
  const wallet = useAnchorWallet();
  const publicKey = wallet?.publicKey || null;

  const program = useMemo(() => (wallet ? getProgram(connection, wallet) : null), [connection, wallet]);
  const readProgram = useMemo(() => getProgram(connection), [connection]);

  const [offers, setOffers] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [solBal, setSolBal] = useState(0);
  const [tokenBal, setTokenBal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastTx, setLastTx] = useState(null);
  const [hist, setHist] = useState([]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [o, p] = await Promise.all([fetchOffers(readProgram), fetchProfiles(readProgram)]);
      setOffers(o);
      setProfiles(p);
      if (publicKey) {
        setSolBal((await connection.getBalance(publicKey)) / LAMPORTS_PER_SOL);
        const ata = getAssociatedTokenAddressSync(PAYMENT_MINT, publicKey);
        const t = await connection.getTokenAccountBalance(ata).catch(() => null);
        setTokenBal(t ? fromUnits(t.value.amount) : 0);
      }
    } catch (e) {
      setError("Couldn't load data from devnet. " + friendly(e));
    } finally {
      setLoading(false);
    }
  }, [readProgram, connection, publicKey]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { if (!publicKey) { setSolBal(0); setTokenBal(0); } }, [publicKey]);

  // Run a transaction: handles busy/error state, records history, refreshes data.
  const act = useCallback(async (label, amount, fn) => {
    setBusy(true); setError(""); setLastTx(null);
    try {
      const sig = await fn(program);
      setLastTx({ label, sig });
      setHist((h) => [{ t: label, a: amount || "", s: sig }, ...h]);
      await new Promise((r) => setTimeout(r, 1500)); // let devnet catch up
      await refresh();
      return sig;
    } catch (e) {
      setError(friendly(e));
      return null;
    } finally {
      setBusy(false);
    }
  }, [program, refresh]);

  const myProfile = publicKey ? profiles[publicKey.toBase58()] || null : null;
  const escrow = useMemo(() => {
    if (!publicKey) return 0;
    return offers
      .filter((o) => o.student.equals(publicKey) && (o.status === "booked" || o.status === "delivered") && o.mint.equals(PAYMENT_MINT))
      .reduce((sum, o) => sum + fromUnits(o.price), 0);
  }, [offers, publicKey]);

  const value = { connected: !!publicKey, publicKey, program, offers, profiles, myProfile, solBal, tokenBal, escrow,
    loading, busy, error, setError, lastTx, hist, act, refresh };
  return <ChainContext.Provider value={value}>{children}</ChainContext.Provider>;
}
