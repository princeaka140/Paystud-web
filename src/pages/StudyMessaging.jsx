import { useEffect, useState } from "react";
import { recordStudyActivity } from "../studyProgress.js";
import { supabase } from "../supabaseClient.js";
import { useMessagingAuth } from "../useMessagingAuth.js";
import { short } from "../solana/config.js";

export function SupabasePartnerBoard({ ownerKey, ownerName, onOpenChat }) {
  const { session, loading: authLoading, error: authError, signIn } = useMessagingAuth();
  const [topic, setTopic] = useState("");
  const [myRequest, setMyRequest] = useState(null);
  const [partner, setPartner] = useState(null);
  const [openRequests, setOpenRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    if (!session) {
      setMyRequest(null);
      setPartner(null);
      setOpenRequests([]);
      return undefined;
    }

    const refreshRequests = async () => {
      const { data: own, error: ownError } = await supabase
        .from("study_partner_requests")
        .select("*")
        .eq("user_id", session.user.id)
        .maybeSingle();
      if (ownError) throw ownError;

      const { data: open, error: openError } = await supabase
        .from("study_partner_requests")
        .select("user_id, wallet_address, display_name, topic, created_at")
        .is("matched_user_id", null)
        .order("created_at", { ascending: true });
      if (openError) throw openError;

      let matchedPartner = null;
      if (own?.matched_user_id) {
        const { data, error: partnerError } = await supabase
          .from("study_partner_requests")
          .select("user_id, wallet_address, display_name, topic")
          .eq("user_id", own.matched_user_id)
          .maybeSingle();
        if (partnerError) throw partnerError;
        matchedPartner = data;
      }
      if (!active) return;
      setMyRequest(own);
      setPartner(matchedPartner);
      setOpenRequests((open || []).filter((item) => item.user_id !== session.user.id));
      setError("");
    };

    setLoading(true);
    refreshRequests()
      .catch((e) => { if (active) setError(e.message || "Couldn't load shared partner requests."); })
      .finally(() => { if (active) setLoading(false); });
    const channel = supabase
      .channel(`study-partners-${session.user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "study_partner_requests" }, () => {
        refreshRequests().catch((e) => { if (active) setError(e.message || "Couldn't refresh partner requests."); });
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" && active) setError("Live partner updates are unavailable. Refresh to retry.");
      });
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [session]);

  const startSearch = async () => {
    const focus = topic.trim();
    if (!focus) return setError("Add a subject or goal to match on.");
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: matchError } = await supabase.rpc("find_study_partner", {
        p_topic: focus,
        p_display_name: ownerName,
      });
      if (matchError) {
        setError(matchError.message);
      } else {
        const result = Array.isArray(data) ? data[0] : data;
        setNotice(result?.status === "paired" ? "You’re matched! Open your private chat to get started." : "Your request is live. We’ll match you when someone selects the same subject.");
        setTopic("");
        recordStudyActivity(ownerKey);
      }
    } catch (e) {
      setError(e.message || "Couldn't create a partner request.");
    } finally {
      setBusy(false);
    }
  };

  const cancelSearch = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: cancelError } = await supabase.rpc("cancel_study_partner_request");
      if (cancelError) setError(cancelError.message);
      else setNotice("Partner request cancelled.");
    } catch (e) {
      setError(e.message || "Couldn't cancel the partner request.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="study-feature">
      <div className="study-feature-heading">
        <div><p className="eyebrow">STAY ACCOUNTABLE</p><h2>Find a study partner</h2></div>
        <span className="study-count">{openRequests.length} looking</span>
      </div>
      <p className="muted">Match with a student on the same subject, then message privately across devices.</p>
      {!session ? (
        <div className="dm-signin">
          <p className="muted">Sign in with your connected wallet to find partners and open private chats.</p>
          <button type="button" className="btn btn-primary" disabled={authLoading || !ownerKey} onClick={signIn}>
            {authLoading ? "Verifying wallet…" : "Sign in with wallet"}
          </button>
        </div>
      ) : myRequest?.matched_user_id ? (
        <div className="study-match-card">
          <span className="study-match-icon" aria-hidden="true">↔</span>
          <div>
            <strong>You're paired with {partner?.display_name || (partner?.wallet_address ? short(partner.wallet_address) : "your study partner")}</strong>
            <p>Studying: {myRequest.topic}</p>
          </div>
        </div>
      ) : myRequest ? (
        <div className="study-match-card is-waiting">
          <span className="study-match-icon" aria-hidden="true">…</span>
          <div><strong>Looking for a partner</strong><p>Topic: {myRequest.topic}. Requests are shared with students on PayStud.</p></div>
          <button className="alt" disabled={busy} onClick={cancelSearch}>Cancel</button>
        </div>
      ) : (
        <div className="study-form-row">
          <label className="study-field-label" htmlFor="partner-topic-shared">Subject or goal</label>
          <div className="study-reply-controls">
            <input id="partner-topic-shared" maxLength={64} placeholder="e.g. Organic chemistry" value={topic} onChange={(event) => setTopic(event.target.value)} />
            <button className="violetbtn" disabled={busy || loading} onClick={startSearch}>{busy ? "Finding…" : "Find a match"}</button>
          </div>
        </div>
      )}
      {authError && <p className="coral" role="alert">{authError}</p>}
      {error && <p className="coral" role="alert">{error}</p>}
      {notice && <p className="mint" role="status">{notice}</p>}
      <div className="study-feed-heading"><h3>Looking for a partner</h3><span>{openRequests.length}</span></div>
      {loading && <p className="muted" role="status">Loading shared partner requests…</p>}
      {!loading && session && openRequests.length === 0 && <div className="study-empty">No one else is looking right now. Start a request and we’ll notify you when there’s a match.</div>}
      {openRequests.map((request) => (
        <article className="study-list-row" key={request.user_id}>
          <div><strong>{request.display_name || short(request.wallet_address)}</strong><p>{request.topic}</p></div>
          <span className="muted">Looking for a match</span>
        </article>
      ))}
      {myRequest?.thread_id && (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onOpenChat?.({
            threadId: myRequest.thread_id,
            title: `Chat with ${partner?.display_name || "your study partner"}`,
          })}
        >
          Open private chat
        </button>
      )}
    </section>
  );
}
