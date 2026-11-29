import { useEffect, useRef, useState } from "react";
import Icon from "./icons.jsx";
import { useMessagingAuth } from "./useMessagingAuth.js";
import { supabase, supabaseConfigured } from "./supabaseClient.js";

export function DirectMessagePanel({ threadId, sessionOfferAddress, title }) {
  const { wallet, walletAddress, session, loading: authLoading, error: authError, signIn } = useMessagingAuth();
  const [activeThreadId, setActiveThreadId] = useState(threadId || "");
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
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
        const { data, error: functionError } = await supabase.functions.invoke("open-session-chat", {
          body: { offerAddress: sessionOfferAddress },
        });
        if (!active) return;
        if (functionError) {
          let message = functionError.message || "Couldn't open the session chat.";
          if (functionError.context instanceof Response) {
            const details = await functionError.context.clone().json();
            message = details?.error || message;
          }
          setError(message);
        } else if (data?.threadId) {
          setActiveThreadId(data.threadId);
        } else {
          setError(data?.error || "The session chat could not be opened.");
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
    <section className="dm-panel" aria-label={title || "Private messages"}>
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
          ) : !loading && <p className="muted">Waiting for the chat to be opened…</p>}
        </>
      )}
    </section>
  );
}

