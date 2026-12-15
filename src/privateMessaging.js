import { supabase } from "./supabaseClient.js";

export async function invokeSessionChat(payload) {
  const { data, error } = await supabase.functions.invoke("open-session-chat", { body: payload });
  if (error) {
    let message = error.message || "Couldn't open the session chat.";
    if (error.name === "FunctionsFetchError") {
      message = "Couldn't reach the session chat service. Check your connection and Supabase function deployment.";
    }
    if (error.context instanceof Response) {
      const responseText = await error.context.clone().text();
      if (responseText) {
        try {
          const details = JSON.parse(responseText);
          message = details?.error || details?.message || responseText;
        } catch {
          message = responseText;
        }
      } else {
        message = `${message} (HTTP ${error.context.status})`;
      }
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function fetchConversations(session, walletAddress) {
  if (!session?.access_token || !walletAddress) throw new Error("Verify your wallet to open your conversations.");
  const response = await fetch("/api/conversations", {
    headers: { Authorization: `Bearer ${session.access_token}`, "X-Wallet-Address": walletAddress },
    cache: "no-store",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || "Couldn't load your conversations. Try again.");
  return data;
}