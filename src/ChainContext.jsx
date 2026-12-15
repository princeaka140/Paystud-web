import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAnchorWallet, useConnection } from "@solana/wallet-adapter-react";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getProgram, fetchOffers, fetchProfiles } from "./solana/program.js";
import { PAYMENT_MINT, PROGRAM_ID, fromUnits } from "./solana/config.js";
import { isBookOffer } from "../shared/bookLoop.js";

const ChainContext = createContext(null);
const MIN_BACKGROUND_REFRESH_INTERVAL = 15_000;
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
  const [liveError, setLiveError] = useState("");
  const [lastTx, setLastTx] = useState(null);
  const [hist, setHist] = useState([]);
  const refreshInFlight = useRef(false);
  const lastRefreshAt = useRef(0);

  const refresh = useCallback(async ({ silent = false } = {}) => {
    if (refreshInFlight.current) return;
    const now = Date.now();
    if (silent && now - lastRefreshAt.current < MIN_BACKGROUND_REFRESH_INTERVAL) return;
    refreshInFlight.current = true;
    lastRefreshAt.current = now;
    if (!silent) setLoading(true);
    try {
      const [offersResult, profilesResult] = await Promise.allSettled([
        fetchOffers(readProgram),
        fetchProfiles(readProgram),
      ]);
      if (offersResult.status === "fulfilled") setOffers(offersResult.value);
      if (profilesResult.status === "fulfilled") setProfiles(profilesResult.value);
      const failedResult = offersResult.status === "rejected" ? offersResult : profilesResult.status === "rejected" ? profilesResult : null;
      if (failedResult) {
        const failedData = offersResult.status === "rejected" && profilesResult.status === "rejected"
          ? "tutors and sessions"
          : offersResult.status === "rejected" ? "sessions" : "tutors";
        setError(`Couldn't load ${failedData} from devnet. ${friendly(failedResult.reason)}`);
      } else {
        setError("");
      }
      if (publicKey) {
        setSolBal((await connection.getBalance(publicKey)) / LAMPORTS_PER_SOL);
        const ata = getAssociatedTokenAddressSync(PAYMENT_MINT, publicKey);
        const t = await connection.getTokenAccountBalance(ata).catch(() => null);
        setTokenBal(t ? fromUnits(t.value.amount) : 0);
      }
    } catch (e) {
      setError("Couldn't load wallet balances from devnet. " + friendly(e));
    } finally {
      refreshInFlight.current = false;
      if (!silent) setLoading(false);
    }
  }, [readProgram, connection, publicKey]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const refreshLiveData = () => {
      if (!document.hidden) refresh({ silent: true });
    };
    const intervalId = window.setInterval(refreshLiveData, 15_000);
    window.addEventListener("focus", refreshLiveData);
    document.addEventListener("visibilitychange", refreshLiveData);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshLiveData);
      document.removeEventListener("visibilitychange", refreshLiveData);
    };
  }, [refresh]);
  useEffect(() => {
    let disposed = false;
    let listenerId;
    let debounceId;

    const subscribe = async () => {
      try {
        const id = await connection.onProgramAccountChange(
          PROGRAM_ID,
          () => {
            if (document.hidden) return;
            window.clearTimeout(debounceId);
            debounceId = window.setTimeout(() => refresh({ silent: true }), 300);
          },
          "confirmed",
        );
        if (disposed) {
          connection.removeProgramAccountChangeListener(id).catch((subscriptionError) => {
            console.error("Could not remove Solana account-change subscription.", subscriptionError);
          });
          return;
        }
        listenerId = id;
        setLiveError("");
      } catch (subscriptionError) {
        if (!disposed) {
          setLiveError(`Real-time updates are unavailable; automatic refresh continues every 15 seconds. ${friendly(subscriptionError)}`);
        }
      }
    };

    subscribe();
    return () => {
      disposed = true;
      window.clearTimeout(debounceId);
      if (listenerId !== undefined) {
        connection.removeProgramAccountChangeListener(listenerId).catch((subscriptionError) => {
          console.error("Could not remove Solana account-change subscription.", subscriptionError);
        });
      }
    };
  }, [connection, refresh]);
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

  const tutorOffers = useMemo(() => offers.filter((offer) => !isBookOffer(offer)), [offers]);
  const bookOffers = useMemo(() => offers.filter(isBookOffer), [offers]);
  const tutorProfiles = useMemo(() => {
    const completed = {};
    for (const offer of tutorOffers) {
      if (offer.status === "completed") {
        const tutor = offer.tutor.toBase58();
        completed[tutor] = (completed[tutor] || 0) + 1;
      }
    }
    return Object.fromEntries(Object.entries(profiles).map(([wallet, profile]) => [wallet, {
      ...profile, sessions: completed[wallet] || 0,
    }]));
  }, [profiles, tutorOffers]);
  const myProfile = publicKey ? tutorProfiles[publicKey.toBase58()] || null : null;
  const clearLastTx = useCallback(() => setLastTx(null), []);
  const escrow = useMemo(() => {
    if (!publicKey) return 0;
    return offers
      .filter((o) => o.student.equals(publicKey) && (o.status === "booked" || o.status === "delivered") && o.mint.equals(PAYMENT_MINT))
      .reduce((sum, o) => sum + fromUnits(o.price), 0);
  }, [offers, publicKey]);

  const value = { connected: !!publicKey, publicKey, program, readProgram, offers: tutorOffers, bookOffers, profiles: tutorProfiles, myProfile, solBal, tokenBal, escrow,
    loading, busy, error, liveError, setError, setLiveError, lastTx, clearLastTx, hist, act, refresh };
  return <ChainContext.Provider value={value}>{children}</ChainContext.Provider>;
}
