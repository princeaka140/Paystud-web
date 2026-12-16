import { useState } from "react";
import { useChain, nowSec } from "../ChainContext.jsx";
import TxNotice from "../TxNotice.jsx";
import { createProfile, createOffer, cancelOffer, markDelivered, claimAfterTimeout, refund } from "../solana/program.js";
import Icon from "../icons.jsx";
import { PAYMENT_MINT, REVIEW_WINDOW, TOKEN_SYMBOL, fromUnits, short } from "../solana/config.js";
import { SessionChatButton } from "../SessionChatButton.jsx";

const when = (ts) => new Date(ts * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const localInput = (ms) => { const d = new Date(ms - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };

const STATUS_TONE = { booked: "blue", delivered: "amber", completed: "green", refunded: "neutral", open: "blue" };

export default function Teach({ onOpenChat }) {
  const { publicKey, myProfile, offers, act, busy } = useChain();
  const [name, setName] = useState("");
  const [form, setForm] = useState({ topic: "", description: "", price: 5, when: localInput(Date.now() + 2 * 3600 * 1000) });
  const [formErr, setFormErr] = useState("");
  const now = nowSec();
  const mine = offers.filter((o) => o.tutor.equals(publicKey) && o.mint.equals(PAYMENT_MINT));

  const post = () => {
    const scheduledAt = Math.floor(new Date(form.when).getTime() / 1000);
    if (!form.topic.trim() || form.topic.length > 64) return setFormErr("Add a topic (up to 64 characters).");
    if (!(Number(form.price) > 0)) return setFormErr("Set a price above zero.");
    if (!(scheduledAt > now + 300)) return setFormErr("Pick a start time at least a few minutes from now.");
    setFormErr("");
    act("Session offer posted", "", (p) => createOffer(p, { topic: form.topic.trim(), price: form.price, scheduledAt, description: form.description }));
  };

  if (!myProfile) {
    return (
      <div className="page page-narrow">
        <header className="page-head">
          <div>
            <h1>Become a tutor</h1>
            <p className="muted">Create your tutor profile once. Your ratings and completed sessions are stored on-chain under your wallet.</p>
          </div>
        </header>
        <TxNotice />
        <section className="surface surface-pad form-stack">
          <label className="field">Display name
            <input maxLength={32} placeholder="e.g. Tobi" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={() => act("Tutor profile created", "", (p) => createProfile(p, name.trim()))}>
            Create tutor profile
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Teach on PayStud</h1>
          <p className="muted">Post a session, get booked, and get paid from escrow once the student confirms.</p>
        </div>
      </header>
      <TxNotice />

      <div className="teach-grid">
        <section className="surface">
          <div className="surface-head"><h2>Post a session</h2></div>
          <div className="surface-pad form-stack">
            <label className="field">What will you teach?
              <input maxLength={64} placeholder="e.g. SN1 vs SN2 reactions" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
            </label>
            <label className="field">Service description
              <textarea rows={5} maxLength={3000} placeholder="Describe what students will learn, your teaching approach, and what the session includes." value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} />
            </label>
            <div className="field-row">
              <label className="field">Price ({TOKEN_SYMBOL})
                <input type="number" min="0" step="0.5" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
              </label>
              <label className="field">Starts
                <input type="datetime-local" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} />
              </label>
            </div>
            {formErr && <p className="coral" role="alert">{formErr}</p>}
            <button className="btn btn-primary" disabled={busy} onClick={post}>Post session</button>
          </div>
        </section>

        <aside className="surface surface-pad profile-summary">
          <span className="tutor-avatar tutor-avatar-lg" aria-hidden="true">{myProfile.name[0]?.toUpperCase()}</span>
          <h2>{myProfile.name}</h2>
          <p className="muted num">{short(publicKey)}</p>
          <dl>
            <div><dt>Sessions</dt><dd className="num">{myProfile.sessions}</dd></div>
            <div><dt>Rating</dt><dd className="num">{myProfile.ratingCount ? `★ ${myProfile.rating.toFixed(1)}` : "None yet"}</dd></div>
          </dl>
        </aside>
      </div>

      <section>
        <div className="sec-head"><h2>My sessions</h2><span className="count-pill">{mine.length}</span></div>
        {mine.length === 0 ? (
          <div className="surface empty-state">
            <span className="empty-icon"><Icon name="inbox" size={20} /></span>
            <strong>No sessions posted</strong>
            <p>Sessions you post will show up here.</p>
          </div>
        ) : (
          <div className="offer-grid">
            {mine.map((o) => {
              const started = now >= o.scheduledAt;
              const claimAt = o.deliveredAt + REVIEW_WINDOW;
              return (
                <article className="surface offer-card" key={o.address.toBase58()}>
                  <div className="offer-top">
                    <p className="offer-topic">“{o.topic}”</p>
                    <span className={`badge badge-${STATUS_TONE[o.status] || "neutral"}`}>{o.status}</span>
                  </div>
                  <div className="offer-meta">
                    <span className="offer-price num">{fromUnits(o.price)} <small>{TOKEN_SYMBOL}</small></span>
                    <span className="offer-when"><Icon name="clock" size={14} /> {when(o.scheduledAt)}</span>
                  </div>
                  {o.status !== "open" && o.status !== "refunded" && <p className="muted">Student: {short(o.student)}</p>}

                  <div className="offer-actions">
                    {o.status === "open" && (
                      <button className="btn btn-danger btn-block" disabled={busy} onClick={() => act("Offer cancelled", "", (p) => cancelOffer(p, o))}>Cancel offer</button>
                    )}
                    {o.status === "booked" && (
                      <>
                        {started
                          ? <button className="btn btn-success btn-block" disabled={busy} onClick={() => act("Session marked delivered", "", (p) => markDelivered(p, o))}>Mark session as delivered</button>
                          : <p className="muted">You can mark this delivered once the session starts.</p>}
                        <button className="btn btn-danger btn-block" disabled={busy} onClick={() => act("Student refunded", "", (p) => refund(p, o))}>Refund student</button>
                      </>
                    )}
                    {o.status === "delivered" && (
                      <>
                        {now >= claimAt
                          ? <button className="btn btn-success btn-block" disabled={busy} onClick={() => act("Payment claimed", "+" + fromUnits(o.price), (p) => claimAfterTimeout(p, o))}>Claim payment</button>
                          : <p className="muted">Waiting for the student to confirm. You can claim payment after {when(claimAt)}.</p>}
                        <button className="btn btn-danger btn-block" disabled={busy} onClick={() => act("Student refunded", "", (p) => refund(p, o))}>Refund student</button>
                      </>
                    )}
                    {o.status === "completed" && <p className="mint">Paid. {o.rated ? "Rated by the student." : "Awaiting rating."}</p>}
                    {o.status === "refunded" && <p className="muted">Refunded to the student.</p>}
                    {["booked", "delivered", "completed"].includes(o.status) && (
                      <SessionChatButton offerAddress={o.address.toBase58()} label="Message student" onOpenChat={onOpenChat} />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
