import { useEffect, useState } from "react";
import { useChain } from "../ChainContext.jsx";
import { useMessagingAuth } from "../useMessagingAuth.js";
import { supabaseConfigured } from "../supabaseClient.js";
import { fetchConversations, invokeSessionChat } from "../privateMessaging.js";
import { short } from "../solana/config.js";
import Icon from "../icons.jsx";

function messageTime(value) {
  const date = new Date(value);
  return date.toLocaleDateString() === new Date().toLocaleDateString()
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function Conversations({ active = true, onOpenChat, setTab }) {
  const { profiles = {}, offers = [], bookOffers = [] } = useChain();
  const { session, walletAddress, loading: authLoading, error: authError, signIn } = useMessagingAuth();
  const [inbox, setInbox] = useState({ threads: [], requests: [] });
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!session) {
      setInbox({ threads: [], requests: [] });
      setLoading(false);
      return undefined;
    }
    if (!active) return undefined;
    let mounted = true;
    let fetching = false;
    const refresh = async () => {
      if (fetching || document.visibilityState === "hidden") return;
      fetching = true;
      try {
        const data = await fetchConversations(session, walletAddress);
        if (mounted) {
          setInbox({ threads: data.threads || [], requests: data.requests || [] });
          setError("");
        }
      } catch (e) {
        if (mounted) setError(e.message || "Couldn't load your conversations.");
      } finally {
        fetching = false;
        if (mounted) setLoading(false);
      }
    };
    setLoading(true);
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, session, version, walletAddress]);

  const details = (item, request = false) => {
    const address = request ? item.offerAddress : item.referenceId;
    const offer = [...offers, ...bookOffers].find(row => row.address.toBase58() === address);
    const isBook = !!offer?.book || offer?.topic?.startsWith("BookLoop:");
    const kind = isBook ? "Book pickup" : item.kind === "study_partner" ? "Study partner" : "Tutoring session";
    return {
      name: profiles[item.otherWallet]?.name || (item.otherWallet ? short(item.otherWallet) : "Study partner"),
      context: offer?.book?.title || offer?.topic?.replace(/^BookLoop:/, "") || kind,
      kind,
      isBook,
    };
  };
  const matches = (item, request) => {
    const info = details(item, request);
    return [info.name, info.context, item.otherWallet, request ? item.message : item.lastMessage?.body]
      .some(value => value?.toLowerCase().includes(query.trim().toLowerCase()));
  };
  const threads = inbox.threads.filter(item => matches(item, false));
  const requests = inbox.requests.filter(item => matches(item, true));
  const incomingCount = inbox.requests.filter(item => item.incoming).length;
  const shownCount = (filter !== "requests" ? threads.length : 0) + (filter !== "chats" ? requests.length : 0);
  const open = (item, request = false) => {
    const info = details(item, request);
    onOpenChat?.({ ...(request ? { sessionOfferAddress: item.offerAddress } : { threadId: item.id }), title: `${info.name} · ${info.context}` });
  };
  const respond = async (request, action) => {
    if (busy) return;
    setBusy(request.id);
    setError("");
    setNotice("");
    try {
      const result = await invokeSessionChat({ action, offerAddress: request.offerAddress, requestId: request.id });
      setVersion(value => value + 1);
      if (result.threadId) {
        const info = details(request, true);
        onOpenChat?.({ threadId: result.threadId, title: `${info.name} · ${info.context}` });
      } else {
        setNotice("Message request declined.");
      }
    } catch (e) {
      setError(e.message || "Couldn't respond to this request.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="page conversations-page">
      <header className="page-head">
        <div><h1>Conversations</h1><p className="muted">Your tutors, study partners, and book pickups in one inbox.</p></div>
        {session && <button className="btn" type="button" disabled={loading} onClick={() => setVersion(value => value + 1)}><Icon name="refresh" size={16} />{loading ? "Refreshing…" : "Refresh"}</button>}
      </header>
      {!supabaseConfigured ? <p className="dm-notice" role="status">Private messaging is currently unavailable.</p> : !session ? (
        <section className="surface conversations-signin">
          <span className="conversation-avatar"><Icon name="lock" size={26} /></span>
          <h2>Open your private inbox</h2>
          <p className="muted">Verify your wallet to see your chats and message requests.</p>
          {authError && <p className="coral" role="alert">{authError}</p>}
          <button className="btn btn-primary" type="button" disabled={authLoading || !walletAddress} onClick={signIn}>{authLoading ? "Verifying wallet…" : "Sign in with wallet"}</button>
        </section>
      ) : (
        <section className="surface conversations-inbox" aria-label="Conversation inbox">
          <div className="conversations-toolbar">
            <div className="conversation-filters" role="group" aria-label="Filter conversations">
              {[["all", "All", inbox.threads.length + inbox.requests.length], ["chats", "Chats", inbox.threads.length], ["requests", "Requests", inbox.requests.length]].map(([value, label, count]) => (
                <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}<span>{count}</span></button>
              ))}
            </div>
            <label className="conversation-search"><Icon name="search" size={18} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search conversations" aria-label="Search conversations" /></label>
          </div>
          {error && <div className="conversation-alert" role="alert"><p>{error}</p><button className="btn btn-sm" type="button" onClick={() => setVersion(value => value + 1)}>Try again</button></div>}
          {notice && <p className="conversation-notice" role="status">{notice}</p>}
          {loading && !inbox.threads.length && !inbox.requests.length ? <div className="empty-state" role="status"><Icon name="refresh" size={24} /><p>Loading your conversations…</p></div> : !shownCount ? (
            <div className="empty-state conversations-empty">
              <span className="empty-icon"><Icon name={query ? "search" : "chat"} size={24} /></span>
              <strong>{query ? "No conversations found" : filter === "requests" ? "No message requests" : "Your next conversation starts here"}</strong>
              <p>{query ? "Try a name, wallet address, subject, or message." : filter === "requests" ? "Incoming and sent requests will appear here." : "Book a tutor or find a study partner to start chatting."}</p>
              {!query && filter !== "requests" && setTab && <button className="btn btn-primary" type="button" onClick={() => setTab("learn")}>Find a tutor<Icon name="arrowUpRight" size={16} /></button>}
            </div>
          ) : (
            <>
              {filter !== "chats" && requests.length > 0 && <section aria-label="Message requests">
                <div className="conversation-section-heading"><h2>Message requests</h2>{incomingCount > 0 && <span>{incomingCount} awaiting your reply</span>}</div>
                <ul className="conversation-list">{requests.map(request => {
                  const info = details(request, true);
                  return <li className="conversation-request" key={request.id}>
                    <button className="conversation-row" type="button" onClick={() => open(request, true)}>
                      <span className={`conversation-avatar${request.incoming ? " is-request" : ""}`} aria-hidden="true">{info.name[0].toUpperCase()}</span>
                      <span className="conversation-summary"><span className="conversation-name">{info.name}<span className={`badge ${request.incoming ? "badge-blue" : "badge-amber"}`}>{request.incoming ? "Incoming" : "Sent"}</span></span><span className="conversation-context">{info.context}</span><span className="conversation-preview">{request.message}</span></span>
                      <span className="conversation-meta"><time dateTime={request.createdAt}>{messageTime(request.createdAt)}</time><Icon name="chevron" size={17} /></span>
                    </button>
                    {request.incoming ? <div className="conversation-request-actions"><button className="btn btn-primary btn-sm" type="button" disabled={!!busy} onClick={() => respond(request, "accept_request")}>{busy === request.id ? "Opening…" : "Accept request"}</button><button className="btn btn-sm" type="button" disabled={!!busy} onClick={() => respond(request, "decline_request")}>Decline</button></div> : <p className="conversation-pending"><Icon name="clock" size={13} />Waiting for acceptance</p>}
                  </li>;
                })}</ul>
              </section>}
              {filter !== "requests" && threads.length > 0 && <section aria-label="Active chats">
                <div className="conversation-section-heading"><h2>Chats</h2><span>{threads.length} {threads.length === 1 ? "conversation" : "conversations"}</span></div>
                <ul className="conversation-list">{threads.map(thread => {
                  const info = details(thread);
                  return <li key={thread.id}><button className="conversation-row" type="button" onClick={() => open(thread)}>
                    <span className={`conversation-avatar${info.isBook ? " is-book" : thread.kind === "study_partner" ? " is-partner" : ""}`} aria-hidden="true">{info.name[0].toUpperCase()}</span>
                    <span className="conversation-summary"><span className="conversation-name">{info.name}</span><span className="conversation-context">{info.context}</span><span className="conversation-preview">{thread.lastMessage ? `${thread.lastMessage.fromMe ? "You · " : ""}${thread.lastMessage.body}` : "Say hello and start the conversation"}</span></span>
                    <span className="conversation-meta"><time dateTime={thread.lastMessage?.createdAt || thread.createdAt}>{messageTime(thread.lastMessage?.createdAt || thread.createdAt)}</time><Icon name="chevron" size={17} /></span>
                  </button></li>;
                })}</ul>
              </section>}
            </>
          )}
        </section>
      )}
    </div>
  );
}