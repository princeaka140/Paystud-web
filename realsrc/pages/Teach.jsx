import { useState } from "react";
import { useChain, nowSec } from "../ChainContext.jsx";
import TxNotice from "../TxNotice.jsx";
import { createProfile, createOffer, cancelOffer, markDelivered, claimAfterTimeout, refund } from "../solana/program.js";
import { PAYMENT_MINT, REVIEW_WINDOW, TOKEN_SYMBOL, fromUnits, short } from "../solana/config.js";

const when = (ts) => new Date(ts * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const localInput = (ms) => { const d = new Date(ms - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };

export default function Teach() {
  const { publicKey, myProfile, offers, act, busy } = useChain();
  const [name, setName] = useState("");
  const [form, setForm] = useState({ topic: "", price: 5, when: localInput(Date.now() + 2 * 3600 * 1000) });
  const [formErr, setFormErr] = useState("");
  const now = nowSec();
  const mine = offers.filter((o) => o.tutor.equals(publicKey) && o.mint.equals(PAYMENT_MINT));

  const post = () => {
    const scheduledAt = Math.floor(new Date(form.when).getTime() / 1000);
    if (!form.topic.trim() || form.topic.length > 64) return setFormErr("Add a topic (up to 64 characters).");
    if (!(Number(form.price) > 0)) return setFormErr("Set a price above zero.");
    if (!(scheduledAt > now + 300)) return setFormErr("Pick a start time at least a few minutes from now.");
    setFormErr("");
    act("Session offer posted", "", (p) => createOffer(p, { topic: form.topic.trim(), price: form.price, scheduledAt }));
  };

  if (!myProfile) {
    return (
      <>
        <h2>Become a tutor</h2>
        <p className="muted">Create your tutor profile once. Your ratings and completed sessions are stored on-chain under your wallet.</p>
        <TxNotice />
        <div className="card">
          <label>Display name<input maxLength={32} placeholder="e.g. Tobi" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <button className="violetbtn" disabled={busy || !name.trim()} onClick={() => act("Tutor profile created", "", (p) => createProfile(p, name.trim()))}>
            Create tutor profile
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <h2>Teach</h2>
      <div className="card row">
        <span><b>{myProfile.name}</b> · {short(publicKey)}</span>
        <span className="muted">{myProfile.sessions} sessions · {myProfile.ratingCount ? `★ ${myProfile.rating.toFixed(1)}` : "No ratings yet"}</span>
      </div>
      <TxNotice />

      <h3>Post a session</h3>
      <div className="card">
        <label>What will you teach?<input maxLength={64} placeholder="e.g. SN1 vs SN2 reactions" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} /></label>
        <label>Price ({TOKEN_SYMBOL})<input type="number" min="0" step="0.5" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
        <label>Starts<input type="datetime-local" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} /></label>
        {formErr && <p className="coral" role="alert">{formErr}</p>}
        <button className="violetbtn" disabled={busy} onClick={post}>Post session</button>
      </div>

      <h3>My sessions</h3>
      {mine.length === 0 && <div className="card"><p className="muted">Sessions you post will show up here.</p></div>}
      {mine.map((o) => {
        const started = now >= o.scheduledAt;
        const claimAt = o.deliveredAt + REVIEW_WINDOW;
        return (
          <div className="card" key={o.address.toBase58()}>
            <p>“{o.topic}”</p>
            <div className="row">
              <span className="num amber">{fromUnits(o.price)} {TOKEN_SYMBOL}</span>
              <span className="muted">{when(o.scheduledAt)} · {o.status}</span>
            </div>
            {o.status !== "open" && o.status !== "refunded" && <p className="muted">Student: {short(o.student)}</p>}

            {o.status === "open" && (
              <button className="bad" disabled={busy} onClick={() => act("Offer cancelled", "", (p) => cancelOffer(p, o))}>Cancel offer</button>
            )}
            {o.status === "booked" && (
              <>
                {started
                  ? <button className="go" disabled={busy} onClick={() => act("Session marked delivered", "", (p) => markDelivered(p, o))}>Mark session as delivered</button>
                  : <p className="muted">You can mark this delivered once the session starts.</p>}
                <button className="bad" disabled={busy} onClick={() => act("Student refunded", "", (p) => refund(p, o))}>Refund student</button>
              </>
            )}
            {o.status === "delivered" && (
              <>
                {now >= claimAt
                  ? <button className="go" disabled={busy} onClick={() => act("Payment claimed", "+" + fromUnits(o.price), (p) => claimAfterTimeout(p, o))}>Claim payment</button>
                  : <p className="muted">Waiting for the student to confirm. You can claim payment after {when(claimAt)}.</p>}
                <button className="bad" disabled={busy} onClick={() => act("Student refunded", "", (p) => refund(p, o))}>Refund student</button>
              </>
            )}
            {o.status === "completed" && <p className="mint">Paid. {o.rated ? "Rated by the student." : "Awaiting rating."}</p>}
            {o.status === "refunded" && <p className="muted">Refunded to the student.</p>}
          </div>
        );
      })}
    </>
  );
}
