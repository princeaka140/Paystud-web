import { createClient } from "npm:@supabase/supabase-js@2";
import { Connection, PublicKey } from "npm:@solana/web3.js@1.95.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const PROGRAM_ID = new PublicKey("DsfJSf1GFf1v2M2oxYYFRcLtNoKTFkRcnhT8vwtQPa1v");
const OFFER_DISCRIMINATOR = new Uint8Array([215, 88, 60, 71, 170, 162, 73, 229]);

function response(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function decodeSessionParticipants(data: Uint8Array) {
  if (data.length < 144 || !OFFER_DISCRIMINATOR.every((byte, index) => data[index] === byte)) {
    throw new Error("The referenced account is not a valid PayStud offer.");
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const topicLength = view.getUint32(112, true);
  const statusOffset = 116 + topicLength + 24;
  if (statusOffset >= data.length) throw new Error("The PayStud offer account is incomplete.");
  const status = data[statusOffset];
  if (![1, 2, 3].includes(status)) {
    throw new Error("Private chat is available after a session is booked.");
  }
  return {
    tutor: new PublicKey(data.slice(8, 40)).toBase58(),
    student: new PublicKey(data.slice(40, 72)).toBase58(),
  };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return response(405, { error: "Method not allowed." });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return response(500, { error: "The messaging function is not configured." });
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization) return response(401, { error: "Sign in with your Solana wallet first." });

  try {
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return response(401, { error: "Your messaging session is invalid. Sign in again." });

    const payload = await request.json();
    if (typeof payload?.offerAddress !== "string") {
      return response(400, { error: "A Solana offer address is required." });
    }
    let offerAddress: PublicKey;
    try {
      offerAddress = new PublicKey(payload.offerAddress);
    } catch {
      return response(400, { error: "The Solana offer address is invalid." });
    }
    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: currentWallet, error: currentWalletError } = await serviceClient
      .from("wallet_profiles")
      .select("wallet_address")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (currentWalletError) throw currentWalletError;
    if (!currentWallet?.wallet_address) {
      return response(403, { error: "Sign in with your connected Solana wallet to open this chat." });
    }

    const rpcUrl = Deno.env.get("SOLANA_RPC_URL") || "https://api.devnet.solana.com";
    const connection = new Connection(rpcUrl, "confirmed");
    let account;
    try {
      account = await connection.getAccountInfo(offerAddress, "confirmed");
    } catch (error) {
      const message = error instanceof Error ? error.message : "RPC request failed.";
      return response(502, { error: `Couldn't verify the session on Solana devnet. ${message}` });
    }
    if (!account || !account.owner.equals(PROGRAM_ID)) {
      return response(404, { error: "The session offer was not found on Solana devnet." });
    }
    const participants = decodeSessionParticipants(account.data);
    const walletAddress = currentWallet.wallet_address;
    if (![participants.student, participants.tutor].includes(walletAddress)) {
      return response(403, { error: "Only the student and tutor for this session can open its chat." });
    }

    const otherWallet = walletAddress === participants.student ? participants.tutor : participants.student;
    const { data: otherProfile, error: otherError } = await serviceClient
      .from("wallet_profiles")
      .select("user_id")
      .eq("wallet_address", otherWallet)
      .maybeSingle();
    if (otherError) throw otherError;
    if (!otherProfile) {
      return response(409, { error: "The other participant needs to sign in to PayStud messaging before this chat can start." });
    }

    const userIds = [userData.user.id, otherProfile.user_id].sort();
    const { data: thread, error: threadError } = await serviceClient
      .from("dm_threads")
      .upsert({
        kind: "tutor_session",
        reference_id: offerAddress.toBase58(),
        participant_a: userIds[0],
        participant_b: userIds[1],
      }, { onConflict: "kind,reference_id" })
      .select("id")
      .single();
    if (threadError) throw threadError;
    return response(200, { threadId: thread.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Couldn't open the session chat.";
    return response(500, { error: message });
  }
});
