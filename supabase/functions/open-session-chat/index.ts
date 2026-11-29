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

function requestState(request: Record<string, unknown>, walletAddress: string) {
  if (request.sender_wallet === walletAddress) {
    return {
      requestState: "outgoing",
      requestId: request.id,
      otherWallet: request.recipient_wallet,
    };
  }
  return {
    requestState: "incoming",
    requestId: request.id,
    senderWallet: request.sender_wallet,
    initialMessage: request.initial_message,
    createdAt: request.created_at,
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
    const action = payload?.action || "open";
    if (!["open", "send_request", "accept_request", "decline_request"].includes(action)) {
      return response(400, { error: "This chat action is not supported." });
    }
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

    const { data: existingThread, error: existingThreadError } = await serviceClient
      .from("dm_threads")
      .select("id, participant_a, participant_b")
      .eq("kind", "tutor_session")
      .eq("reference_id", offerAddress.toBase58())
      .maybeSingle();
    if (existingThreadError) throw existingThreadError;
    if (existingThread) {
      if (![existingThread.participant_a, existingThread.participant_b].includes(userData.user.id)) {
        return response(403, { error: "Only session participants can open this chat." });
      }
      if (action !== "accept_request") {
        return response(200, { threadId: existingThread.id });
      }
    }

    const otherWallet = walletAddress === participants.student ? participants.tutor : participants.student;

    if (action === "open" || action === "send_request") {
      const { data: pendingRequest, error: pendingRequestError } = await serviceClient
        .from("dm_message_requests")
        .select("id, sender_wallet, recipient_wallet, initial_message, created_at")
        .eq("offer_address", offerAddress.toBase58())
        .eq("status", "pending")
        .maybeSingle();
      if (pendingRequestError) throw pendingRequestError;
      if (pendingRequest) return response(200, requestState(pendingRequest, walletAddress));

      if (action === "open") {
        const { data: declinedRequest, error: declinedRequestError } = await serviceClient
          .from("dm_message_requests")
          .select("sender_wallet, recipient_wallet")
          .eq("offer_address", offerAddress.toBase58())
          .eq("status", "declined")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (declinedRequestError) throw declinedRequestError;
        if (declinedRequest?.sender_wallet === walletAddress) {
          return response(200, { requestState: "declined", otherWallet });
        }
        return response(200, { requestState: "compose", otherWallet });
      }

      const initialMessage = typeof payload?.message === "string" ? payload.message.trim() : "";
      if (initialMessage.length < 1 || initialMessage.length > 4000) {
        return response(400, { error: "Write a first message between 1 and 4000 characters." });
      }
      const { data: newRequest, error: insertRequestError } = await serviceClient
        .from("dm_message_requests")
        .insert({
          offer_address: offerAddress.toBase58(),
          sender_user_id: userData.user.id,
          sender_wallet: walletAddress,
          recipient_wallet: otherWallet,
          initial_message: initialMessage,
        })
        .select("id, sender_wallet, recipient_wallet, initial_message, created_at")
        .single();
      if (insertRequestError) {
        if (insertRequestError.code === "23505") {
          const { data: concurrentRequest, error: concurrentRequestError } = await serviceClient
            .from("dm_message_requests")
            .select("id, sender_wallet, recipient_wallet, initial_message, created_at")
            .eq("offer_address", offerAddress.toBase58())
            .eq("status", "pending")
            .maybeSingle();
          if (concurrentRequestError) throw concurrentRequestError;
          if (concurrentRequest) return response(200, requestState(concurrentRequest, walletAddress));
        }
        throw insertRequestError;
      }
      return response(200, requestState(newRequest, walletAddress));
    }

    if (typeof payload?.requestId !== "string") {
      return response(400, { error: "A message request ID is required." });
    }
    const { data: messageRequest, error: messageRequestError } = await serviceClient
      .from("dm_message_requests")
      .select("id, sender_user_id, sender_wallet, recipient_wallet, initial_message, status, thread_id")
      .eq("id", payload.requestId)
      .eq("offer_address", offerAddress.toBase58())
      .maybeSingle();
    if (messageRequestError) throw messageRequestError;
    if (!messageRequest) return response(404, { error: "This message request was not found." });
    if (walletAddress !== messageRequest.recipient_wallet) {
      return response(403, { error: "Only the message recipient can respond to this request." });
    }

    if (action === "decline_request") {
      if (messageRequest.status === "accepted" && messageRequest.thread_id) {
        return response(200, { threadId: messageRequest.thread_id });
      }
      if (messageRequest.status === "pending") {
        const { error: declineError } = await serviceClient
          .from("dm_message_requests")
          .update({ status: "declined", responded_at: new Date().toISOString() })
          .eq("id", messageRequest.id)
          .eq("status", "pending");
        if (declineError) throw declineError;
      }
      return response(200, { requestState: "declined" });
    }

    if (messageRequest.status === "declined") {
      return response(409, { error: "This message request was declined." });
    }
    if (messageRequest.status === "accepted" && messageRequest.thread_id) {
      return response(200, { threadId: messageRequest.thread_id });
    }

    const { data: senderProfile, error: senderProfileError } = await serviceClient
      .from("wallet_profiles")
      .select("wallet_address")
      .eq("user_id", messageRequest.sender_user_id)
      .maybeSingle();
    if (senderProfileError) throw senderProfileError;
    if (senderProfile?.wallet_address !== messageRequest.sender_wallet) {
      return response(409, { error: "The sender's verified wallet is no longer available." });
    }

    const userIds = [userData.user.id, messageRequest.sender_user_id].sort();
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

    const { error: initialMessageError } = await serviceClient
      .from("dm_messages")
      .upsert({
        request_id: messageRequest.id,
        thread_id: thread.id,
        sender_id: messageRequest.sender_user_id,
        body: messageRequest.initial_message,
      }, { onConflict: "request_id", ignoreDuplicates: true });
    if (initialMessageError) throw initialMessageError;

    const { error: acceptError } = await serviceClient
      .from("dm_message_requests")
      .update({
        status: "accepted",
        thread_id: thread.id,
        responded_at: new Date().toISOString(),
      })
      .eq("id", messageRequest.id)
      .eq("status", "pending");
    if (acceptError) throw acceptError;
    return response(200, { threadId: thread.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Couldn't open the session chat.";
    console.error("open-session-chat failed:", error);
    return response(500, { error: message });
  }
});
