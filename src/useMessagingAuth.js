import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { getMessagingSession, signInForMessaging } from "./messagingAuth.js";
import { supabase, supabaseConfigured } from "./supabaseClient.js";

export function useMessagingAuth() {
  const wallet = useWallet();
  const walletAddress = wallet.publicKey?.toBase58() || "";
  const [session, setSession] = useState(null);
  const [verifiedWallet, setVerifiedWallet] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const refreshSession = useCallback(async () => {
    if (!supabaseConfigured || !walletAddress) {
      setSession(null);
      return null;
    }
    const current = await getMessagingSession(walletAddress);
    setSession(current);
    setVerifiedWallet(walletAddress);
    return current;
  }, [walletAddress]);

  useEffect(() => {
    let active = true;
    if (!supabaseConfigured || !walletAddress) {
      setSession(null);
      return undefined;
    }
    const check = async () => {
      try {
        const current = await getMessagingSession(walletAddress);
        if (active) {
          setSession(current);
          setVerifiedWallet(walletAddress);
          setError("");
        }
      } catch (e) {
        if (active) {
          setSession(null);
          setError(e.message || "Couldn't verify your messaging session.");
        }
      }
    };
    check();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      window.setTimeout(check, 0);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [walletAddress]);

  const signIn = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const current = await signInForMessaging(wallet, walletAddress);
      setSession(current);
      setVerifiedWallet(walletAddress);
      return current;
    } catch (e) {
      setError(e.message || "Couldn't sign in to private messaging.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [wallet, walletAddress]);

  return { wallet, walletAddress, session: verifiedWallet === walletAddress ? session : null, loading, error, setError, signIn, refreshSession };
}
