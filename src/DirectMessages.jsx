import { Fragment, useEffect, useRef, useState } from "react";
import Icon from "./icons.jsx";
import { useMessagingAuth } from "./useMessagingAuth.js";
import { supabase, supabaseConfigured } from "./supabaseClient.js";
import { invokeSessionChat } from "./privateMessaging.js";
import { short } from "./solana/config.js";

export function DirectMessagePanel({ threadId, sessionOfferAddress, title, fullPage = false }) {
  const { walletAddress, session, loading: authLoading, error: authError, signIn } = useMessagingAuth();
  const [activeThreadId, setActiveThreadId] = useState(threadId || "");
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [requestState, setRequestState] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef(null);
  const messageListRef = useRef(null);
  const followMessages = useRef(true);
  const draftRef = useRef(null);

  useEffect(() => {
    setActiveThreadId(threadId || "");
    setRequestState(null);
    setDraft("");
    setError("");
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
    setMessages([]);
    followMessages.current = true;
    let loadVersion = 0;
    const loadMessages = async () => {
      const currentVersion = ++loadVersion;
      try {
        const { data, error: queryError } = await supabase
          .from("dm_messages")
          .select("id, sender_id, body, created_at")
          .eq("thread_id", activeThreadId)
          .order("created_at", { ascending: false })
          .limit(200);
        if (!active || currentVersion !== loadVersion) return;
        if (queryError) setError(queryError.message);
        else { setMessages((data || []).slice().reverse()); setError(""); }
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

  useEffect(() => {
    if (followMessages.current) bottomRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  useEffect(() => {
    if (!draftRef.current) return;
    draftRef.current.style.height = "auto";
    draftRef.current.style.height = Math.min(draftRef.current.scrollHeight + 2, 140) + "px";
  }, [draft, activeThreadId]);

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
    if (!body || body.length > 4000 || !activeThreadId || sending) return;
    setSending(true);
    setError("");
    try {
      const { data: sent, error: insertError } = await supabase.from("dm_messages").insert({
        thread_id: activeThreadId,
        body,
      }).select("id, sender_id, body, created_at").single();
      if (insertError) setError(insertError.message);
      else {
        followMessages.current = true;
        setMessages(current => current.some(message => message.id === sent.id) ? current : [...current, sent]);
        setDraft(current => current.trim() === body ? "" : current);
        draftRef.current?.focus();
      }
    } catch (e) {
      setError(e.message || "Couldn't send the message.");
    } finally {
      setSending(false);
    }
  };

  if (!supabaseConfigured) {
    return <p className="dm-notice" role="status">Private messaging is currently unavailable.</p>;
  }

  return (
    <section className={`dm-panel${fullPage ? " dm-panel-fullpage" : ""}`} aria-label={title || "Private messages"}>
      <div className="dm-panel-heading">
        <div className="dm-chat-identity"><span className="conversation-avatar" aria-hidden="true"><Icon name="chat" size={22} /></span><div><h3>{title || "Direct messages"}</h3><p className="muted">Private conversation</p></div></div>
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
              <div ref={messageListRef} className="dm-message-list" role="log" aria-live="polite" aria-label="Messages" onScroll={() => {
                const list = messageListRef.current;
                followMessages.current = list.scrollHeight - list.scrollTop - list.clientHeight < 100;
              }}>
                {!messages.length && !loading && <div className="dm-empty"><span className="empty-icon"><Icon name="chat" size={26} /></span><strong>Say hello</strong><p>Plan your session, share a question, or get to know your study partner.</p></div>}
                {messages.map((message, index) => {
                  const own = message.sender_id === session.user.id;
                  const date = new Date(message.created_at);
                  const showDate = index === 0 || date.toDateString() !== new Date(messages[index - 1].created_at).toDateString();
                  return <Fragment key={message.id}>
                    {showDate && <div className="dm-date-divider"><time dateTime={message.created_at}>{date.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}</time></div>}
                    <article className={
                      "dm-message" + (own ? " is-own" : "")
                    } aria-label={own ? "Your message" : "Received message"}>
                      <p>{message.body}</p>
                      <div className="dm-message-meta"><time dateTime={message.created_at} title={date.toLocaleString()}>{date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>{own && <span aria-label="Sent"><Icon name="check" size={12} /></span>}</div>
                    </article>
                  </Fragment>;
                })}
                <span ref={bottomRef} />
              </div>
              <form className="dm-composer" onSubmit={send}>
                <textarea ref={draftRef} rows={1} maxLength={4000} value={draft} onChange={event => setDraft(event.target.value)} placeholder="Write a message…" aria-label="Message" onKeyDown={event => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form.requestSubmit();
                  }
                }} />
                <button className="btn btn-primary" type="submit" disabled={sending || !draft.trim()}><span>{sending ? "Sending…" : "Send"}</span><Icon name="arrowUpRight" size={18} /></button>
                <span className="dm-composer-hint">Enter to send · Shift + Enter for a new line</span>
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
