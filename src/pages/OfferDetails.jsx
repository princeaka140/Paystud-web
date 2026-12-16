import ServiceDescription from "../ServiceDescription.jsx";
import SessionReview from "../SessionReview.jsx";
import Icon from "../icons.jsx";
import { PAYMENT_MINT, TOKEN_SYMBOL, fromUnits, short } from "../solana/config.js";

const when = (ts) => new Date(ts * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const STATUS_TONE = { booked: "blue", delivered: "amber", completed: "green", refunded: "neutral", open: "blue" };

export default function OfferDetails({ offer, profiles, publicKey, busy, book, setTab, onBack, onOpenTutor }) {
  const tutorAddress = offer.tutor.toBase58();
  const profile = profiles[tutorAddress];
  const now = Math.floor(Date.now() / 1000);
  const isFuture = offer.scheduledAt > now;
  const supportedMint = offer.mint.equals(PAYMENT_MINT);
  const bookable = offer.status === "open" && isFuture && supportedMint;
  const status = offer.status === "open" && !isFuture ? "expired" : offer.status;

  return (
    <div className="page">
      <header className="page-head tutor-profile-head">
        <div>
          <button className="btn btn-sm tutor-back" type="button" onClick={onBack}>← Back</button>
          <p className="eyebrow">SESSION OFFER</p>
          <h1>{offer.topic}</h1>
          <p className="muted">On-chain offer details and booking availability.</p>
        </div>
        <span className={`badge badge-${STATUS_TONE[status] || "neutral"}`}>{status}</span>
      </header>

      <section className="surface offer-detail-card">
        <div className="offer-detail-tutor">
          <span className="tutor-avatar tutor-avatar-lg" aria-hidden="true">{(profile?.name || "?")[0].toUpperCase()}</span>
          <div>
            <p className="eyebrow">TUTOR</p>
            <button className="tutor-profile-link" type="button" onClick={() => onOpenTutor(tutorAddress)}>
              {profile?.name || short(offer.tutor)} <span aria-hidden="true">→</span>
            </button>
            <p className="muted wallet-address">{tutorAddress}</p>
            {profile && <p className="muted">{profile.sessions} completed sessions · {profile.ratingCount ? `★ ${profile.rating.toFixed(1)} (${profile.ratingCount} ratings)` : "No ratings yet"}</p>}
          </div>
        </div>

        <ServiceDescription offer={offer} />
        <SessionReview key={offer.address.toBase58()} offer={offer} />
        <dl className="offer-detail-meta">
          <div><dt>Topic</dt><dd>{offer.topic}</dd></div>
          <div><dt>Price</dt><dd>{fromUnits(offer.price)} {TOKEN_SYMBOL}</dd></div>
          <div><dt>Scheduled</dt><dd><Icon name="clock" size={14} /> {when(offer.scheduledAt)}</dd></div>
          <div><dt>Offer account</dt><dd className="sig">{offer.address.toBase58()}</dd></div>
          <div><dt>Offer ID</dt><dd>{offer.offerId.toString()}</dd></div>
          <div><dt>Payment mint</dt><dd className="sig">{offer.mint.toBase58()}</dd></div>
          <div><dt>Student</dt><dd className="sig">{offer.status === "open" ? "Not booked yet" : offer.student.toBase58()}</dd></div>
          <div><dt>Rating submitted</dt><dd>{offer.rated ? "Yes" : "No"}</dd></div>
          {offer.deliveredAt > 0 && <div><dt>Delivered</dt><dd>{when(offer.deliveredAt)}</dd></div>}
        </dl>

        {bookable ? (
          offer.tutor.equals(publicKey) ? (
            <div className="own-offer-note">
              <p>This is your offer. Switch wallets to book it as a student.</p>
              <button className="btn btn-sm" onClick={() => setTab("teach")}>Manage your offer</button>
            </div>
          ) : (
            <button className="btn btn-primary btn-block" disabled={busy} onClick={() => book(offer)}>
              Book and lock {fromUnits(offer.price)} {TOKEN_SYMBOL}
            </button>
          )
        ) : (
          <p className="muted offer-availability">
            {offer.status !== "open" ? "This offer is not currently bookable." : !isFuture ? "This offer date has passed." : "This offer uses a payment token not supported by this wallet."}
          </p>
        )}
      </section>
    </div>
  );
}
