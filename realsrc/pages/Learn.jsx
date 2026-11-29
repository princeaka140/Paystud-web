import { useState } from "react";
import { useChain, nowSec } from "../ChainContext.jsx";
import TxNotice from "../TxNotice.jsx";
import { bookSession, confirmComplete, refund, leaveRating } from "../solana/program.js";
import { PAYMENT_MINT, NO_SHOW_WINDOW, TOKEN_SYMBOL, fromUnits, short } from "../solana/config.js";

const when = (ts) => new Date(ts * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

function TutorLine({ o, profiles }) {
  const p = profiles[o.tutor.toBase58()];
  return (
    <>
      <h3>{p?.name || short(o.tutor)}</h3>
      <p className="muted">
        {p ? `${p.sessions} sessions · ` : ""}
        {p && p.ratingCount ? `★ ${p.rating.toFixed(1)} (${p.ratingCount})` : "No ratings yet"}
      </p>
    </>
  );
}

export default function Learn({ setTab }) {
  const { publicKey, offers, profiles, act, busy, refresh, loading } = useChain();
  const [rate, setRate] = useState({});
  const now = nowSec();
  const sameMint = (o) => o.mint.equals(PAYMENT_MINT);

  const open = offers.filter((o) => o.status === "open" && o.scheduledAt > now && sameMint(o));
  const mine = offers.filter((o) => o.student.equals(publicKey) && sameMint(o));

  const book = (o) => act("Session booked, payment locked in escrow", "−" + fromUnits(o.price), (p) => bookSession(p, o));

  return (
    <>
      <div className="row">
        <h2>Find a tutor</h2>
        <button className="alt" style={{ width: "auto" }} disabled={loading} onClick={refresh}>{loading ? "Refreshing…" : "Refresh"}</button>
      </div>
      <p className="muted">
        Pick a session and pay into escrow. Your {TOKEN_SYMBOL} stays locked in the program until you confirm the session.
        PayStud supports teaching and guidance, not finished graded work.
      </p>
      <TxNotice />

      {open.length === 0 && (
        <div className="card"><p className="muted">No open sessions yet. Ask a tutor to post one, or post your own from the Teach tab.</p></div>
      )}
      {open.map((o) => (
        <div className="card" key={o.address.toBase58()}>
          <TutorLine o={o} profiles={profiles} />
          <p>“{o.topic}”</p>
          <div className="row">
            <span className="num amber">{fromUnits(o.price)} {TOKEN_SYMBOL}</span>
            <span className="muted">{when(o.scheduledAt)}</span>
          </div>
          {o.tutor.equals(publicKey) ? (
            <div className="own-offer-note">
              <p className="muted">This is your offer. Switch wallets to book it as a student.</p>
              <button className="alt" onClick={() => setTab("teach")}>Manage your offer</button>
            </div>
          ) : (
            <button className="violetbtn" disabled={busy} onClick={() => book(o)}>Book and lock {fromUnits(o.price)} {TOKEN_SYMBOL}</button>
          )}
        </div>
      ))}

      <h2 style={{ marginTop: 28 }}>My sessions</h2>
      {mine.length === 0 && <div className="card"><p className="muted">Sessions you book will show up here.</p></div>}
      {mine.map((o) => {
        const started = now >= o.scheduledAt;
        const noShow = now >= o.scheduledAt + NO_SHOW_WINDOW;
        return (
          <div className="card" key={o.address.toBase58()}>
            <TutorLine o={o} profiles={profiles} />
            <p>“{o.topic}”</p>
            <div className="row">
              <span className="num amber">{fromUnits(o.price)} {TOKEN_SYMBOL}</span>
              <span className="muted">{when(o.scheduledAt)} · {o.status}</span>
            </div>

            {(o.status === "booked" || o.status === "delivered") && (
              <>
                {(o.status === "delivered" || started) && (
                  <button className="go" disabled={busy} onClick={() => act("Payment released to the tutor", "−0", (p) => confirmComplete(p, o))}>
                    Confirm session and release payment
                  </button>
                )}
                {o.status === "booked" && !started && (
                  <button className="bad" disabled={busy} onClick={() => act("Session cancelled, refunded in full", "+" + fromUnits(o.price), (p) => refund(p, o))}>
                    Cancel and refund
                  </button>
                )}
                {o.status === "booked" && noShow && (
                  <button className="bad" disabled={busy} onClick={() => act("Refunded after tutor no-show", "+" + fromUnits(o.price), (p) => refund(p, o))}>
                    Tutor didn’t show up: reclaim funds
                  </button>
                )}
                {o.status === "booked" && started && !noShow && (
                  <p className="muted">If the tutor doesn’t show up, you can reclaim your funds 24 hours after the start time.</p>
                )}
                {o.status === "delivered" && (
                  <p className="muted">The tutor marked this delivered. Confirm within 72 hours, or they can claim payment.</p>
                )}
              </>
            )}

            {o.status === "completed" && !o.rated && (
              <>
                <p>How was {profiles[o.tutor.toBase58()]?.name || "your tutor"}?</p>
                <div className="row">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} className={rate[o.address.toBase58()] === n ? "violetbtn" : "alt"}
                      onClick={() => setRate({ ...rate, [o.address.toBase58()]: n })}>{n}★</button>
                  ))}
                </div>
                <button className="violetbtn" disabled={busy || !rate[o.address.toBase58()]}
                  onClick={() => act("Rating saved on-chain", "", (p) => leaveRating(p, o, rate[o.address.toBase58()]))}>
                  Submit rating
                </button>
              </>
            )}
            {o.status === "completed" && o.rated && <p className="mint">Completed and rated. Thank you!</p>}
            {o.status === "refunded" && <p className="muted">Refunded.</p>}
          </div>
        );
      })}
    </>
  );
}
