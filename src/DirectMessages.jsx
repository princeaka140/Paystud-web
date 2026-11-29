import { useEffect, useRef, useState } from "react";
import Icon from "./icons.jsx";
import { useMessagingAuth } from "./useMessagingAuth.js";
import { supabase, supabaseConfigured } from "./supabaseClient.js";
import { short } from "./solana/config.js";

async function invokeSessionChat(payload) {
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

export function DirectMessagePanel({ threadId, sessionOfferAddress, title, fullPage = false }) {
  const { wallet, walletAddress, session, loading: authLoading, error: authError, signIn } = useMessagingAuth();
  const [activeThreadId, setActiveThreadId] = useState(threadId || "");
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [requestState, setRequestState] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef(null);

  useEffect(() => {
    setActiveThreadId(threadId || "");
  }, [threadId]);

  useEffect(() => {
    let active = true;
    if (!session || !sessionOfferAddress || threadId) return undefined;
    const openThread = async () => {
      setLoading(true);
      setError("");
      try {
        const data = await invokeSessionChat({ action: "open", offerAddress: sessionOfferAddress });
        if (!active) return;
        if (data?.threadId) {
          setActiveThreadId(data.threadId);
          setRequestState(null);
        } else if (data?.requestState) {
          setRequestState(data);
        } else {
          setError("The session chat service returned an unexpected response.");
        }
      } catch (e) {
        if (active) setError(e.message || "Couldn't open the session chat.");
      } finally {
        if (active) setLoading(false);
      }
    };
    openThread();
    return () => { active = false; };
  }, [session, sessionOfferAddress, threadId]);

  useEffect(() => {
    let active = true;
    if (!session || !activeThreadId) {
      setMessages([]);
      return undefined;
    }
    const loadMessages = async () => {
      try {
        const { data, error: queryError } = await supabase
          .from("dm_messages")
          .select("id, sender_id, body, created_at")
          .eq("thread_id", activeThreadId)
          .order("created_at", { ascending: true })
          .limit(200);
        if (!active) return;
        if (queryError) setError(queryError.message);
        else setMessages(data || []);
      } catch (e) {
        if (active) setError(e.message || "Couldn't load private messages.");
      }
    };
    setLoading(true);
    loadMessages().finally(() => { if (active) setLoading(false); });
    const channel = supabase
      .channel(`dm-${activeThreadId}`)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "dm_messages",
        filter: `thread_id=eq.${activeThreadId}`,
      }, loadMessages)
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" && active) setError("Live message updates are unavailable. Refresh to retry.");
      });
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [activeThreadId, session]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "nearest" }); }, [messages]);

  const sendRequest = async (event) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || requestBusy || !sessionOfferAddress) return;
    setRequestBusy(true);
    setError("");
    try {
      const data = await invokeSessionChat({
        action: "send_request",
        offerAddress: sessionOfferAddress,
        message,
      });
      if (data?.threadId) {
        setActiveThreadId(data.threadId);
        setRequestState(null);
      } else {
        setRequestState(data);
      }
      setDraft("");
    } catch (e) {
      setError(e.message || "Couldn't send the message request.");
    } finally {
      setRequestBusy(false);
    }
  };

  const respondToRequest = async (action) => {
    if (!requestState?.requestId || requestBusy || !sessionOfferAddress) return;
    setRequestBusy(true);
    setError("");
    try {
      const data = await invokeSessionChat({
        action,
        offerAddress: sessionOfferAddress,
        requestId: requestState.requestId,
      });
      if (data?.threadId) {
        setActiveThreadId(data.threadId);
        setRequestState(null);
      } else {
        setRequestState(data);
      }
    } catch (e) {
      setError(e.message || "Couldn't respond to the message request.");
    } finally {
      setRequestBusy(false);
    }
  };

  const refreshRequest = async () => {
    if (!sessionOfferAddress || requestBusy) return;
    setRequestBusy(true);
    setError("");
    try {
      const data = await invokeSessionChat({ action: "open", offerAddress: sessionOfferAddress });
      if (data?.threadId) {
        setActiveThreadId(data.threadId);
        setRequestState(null);
      } else {
        setRequestState(data);
      }
    } catch (e) {
      setError(e.message || "Couldn't check the message request.");
    } finally {
      setRequestBusy(false);
    }
  };

  const send = async (event) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body || !activeThreadId || sending) return;
    setSending(true);
    setError("");
    try {
      const { error: insertError } = await supabase.from("dm_messages").insert({
        thread_id: activeThreadId,
        body,
      });
      if (insertError) setError(insertError.message);
      else setDraft("");
    } catch (e) {
      setError(e.message || "Couldn't send the message.");
    } finally {
      setSending(false);
    }
  };

  if (!supabaseConfigured) {
    return <p className="dm-notice" role="status">Private DMs need Supabase. Configure the Supabase URL and publishable key, then apply the included migration.</p>;
  }

  return (
    <section className={`dm-panel${fullPage ? " dm-panel-fullpage" : ""}`} aria-label={title || "Private messages"}>
      <div className="dm-panel-heading">
        <div><p className="eyebrow">PRIVATE CHAT</p><h3>{title || "Direct messages"}</h3></div>
        <span className="dm-secure-label"><Icon name="lock" size={14} /> Participants only</span>
      </div>
      {authError && <p className="coral" role="alert">{authError}</p>}
      {!session ? (
        <div className="dm-signin">
          <p className="muted">Verify your connected wallet to access this private conversation.</p>
          <button type="button" className="btn btn-primary" disabled={authLoading || !walletAddress} onClick={signIn}>
            {authLoading ? "Verifying wallet…" : "Sign in with wallet"}
          </button>
        </div>
      ) : (
        <>
          {error && <p className="coral" role="alert">{error}</p>}
          {loading && <p className="muted" role="status">Loading conversation…</p>}
          {activeThreadId ? (
            <>
              <div className="dm-message-list" role="log" aria-live="polite" aria-label="Messages">
                {!messages.length && !loading && <p className="muted">No messages yet. Start the conversation.</p>}
                {messages.map((message) => (
                  <article className={`dm-message${message.sender_id === session.user.id ? " is-own" : ""}`} key={message.id}>
                    <p>{message.body}</p>
                    <time dateTime={message.created_at}>{new Date(message.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</time>
                  </article>
                ))}
                <span ref={bottomRef} />
              </div>
              <form className="dm-composer" onSubmit={send}>
                <input maxLength={4000} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a private message…" aria-label="Message" />
                <button className="btn btn-primary" type="submit" disabled={sending || !draft.trim()}>{sending ? "Sending…" : "Send"}</button>
              </form>
            </>
          ) : !loading && requestState?.requestState === "compose" ? (
            <form className="dm-request-compose" onSubmit={sendRequest}>
              <p className="muted">Send a first message. The other participant can accept or decline your request.</p>
              <textarea
                maxLength={4000}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Write your message request…"
                aria-label="First message"
              />
              <button className="btn btn-primary" type="submit" disabled={requestBusy || !draft.trim()}>
                {requestBusy ? "Sending…" : "Send message request"}
              </button>
            </form>
          ) : !loading && requestState?.requestState === "outgoing" ? (
            <div className="dm-request-card">
              <strong>Message request sent</strong>
              <p className="muted">Waiting for {short(requestState.otherWallet)} to accept.</p>
              <button className="btn btn-sm" type="button" disabled={requestBusy} onClick={refreshRequest}>
                {requestBusy ? "Checking…" : "Check request"}
              </button>
            </div>
          ) : !loading && requestState?.requestState === "incoming" ? (
            <div className="dm-request-card">
              <strong>Message request from {short(requestState.senderWallet)}</strong>
              <p className="dm-request-message">{requestState.initialMessage}</p>
              <div className="dm-request-actions">
                <button className="btn btn-primary" type="button" disabled={requestBusy} onClick={() => respondToRequest("accept_request")}>
                  {requestBusy ? "Opening…" : "Accept and open chat"}
                </button>
                <button className="btn" type="button" disabled={requestBusy} onClick={() => respondToRequest("decline_request")}>Decline</button>
              </div>
            </div>
          ) : !loading && requestState?.requestState === "declined" ? (
            <div className="dm-request-card"><p className="muted">This message request was declined.</p></div>
          ) : !loading && !error && !requestState ? (
            <p className="muted">Preparing the message request…</p>
          ) : null}
        </>
      )}
    </section>
  );
}
