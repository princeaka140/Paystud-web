import { supabase, supabaseConfigured } from "./supabaseClient.js";

export async function getMessagingSession(walletAddress) {
  if (!supabaseConfigured) return null;
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const session = sessionData.session;
  if (!session || !walletAddress) return null;

  const { data: profile, error } = await supabase
    .from("wallet_profiles")
    .select("wallet_address")
    .eq("user_id", session.user.id)
    .maybeSingle();
  if (error) throw error;
  return profile?.wallet_address === walletAddress ? session : null;
}

export async function signInForMessaging(wallet, walletAddress) {
  if (!supabaseConfigured) throw new Error("Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to enable private messaging.");
  if (!wallet?.connected || !wallet.publicKey || !wallet.signMessage) {
    throw new Error("Connect a Solana wallet that supports message signing to use private messaging.");
  }
  if (wallet.publicKey.toBase58() !== walletAddress) {
    throw new Error("The connected wallet changed. Reopen messaging and try again.");
  }

  const { data, error } = await supabase.auth.signInWithWeb3({
    chain: "solana",
    statement: "Sign in to PayStud messaging. This verifies wallet ownership and does not send a transaction.",
    wallet,
  });
  if (error) throw error;
  if (!data?.user || !data.session) throw new Error("Supabase did not return a signed-in messaging session.");

  const { data: profile, error: profileError } = await supabase
    .from("wallet_profiles")
    .select("wallet_address")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (profile?.wallet_address !== walletAddress) {
    await supabase.auth.signOut();
    throw new Error("Supabase could not verify that this messaging session belongs to your connected wallet.");
  }
  return data.session;
}
