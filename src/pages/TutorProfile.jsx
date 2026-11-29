import { useState } from "react";
import Icon from "../icons.jsx";
import { TOKEN_SYMBOL, fromUnits, short } from "../solana/config.js";

const when = (ts) => new Date(ts * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const STATUS_TONE = { booked: "blue", delivered: "amber", completed: "green", refunded: "neutral", open: "blue" };

export default function TutorProfile({ address, profile, offers, onBack, onOpenOffer }) {
  const [offerPage, setOfferPage] = useState(0);
  const name = profile?.name || short(address);
  const now = Math.floor(Date.now() / 1000);
  const pageSize = 25;
  const pageOffers = offers.slice(offerPage * pageSize, (offerPage + 1) * pageSize);
  const pageCount = Math.ceil(offers.length / pageSize);

  return (
    <div className="page">
      <header className="page-head tutor-profile-head">
        <div>
          <button className="btn btn-sm tutor-back" type="button" onClick={onBack}>← Back to tutors</button>
          <p className="eyebrow">TUTOR PROFILE</p>
          <div className="profile-title">
            <span className="tutor-avatar tutor-avatar-lg" aria-hidden="true">{(name || "?")[0].toUpperCase()}</span>
            <div>
              <h1>{name}</h1>
              <p className="muted wallet-address">{address}</p>
            </div>
          </div>
          <p className="muted">
            {profile ? `${profile.sessions} completed sessions · ${profile.ratingCount ? `★ ${profile.rating.toFixed(1)} (${profile.ratingCount} ratings)` : "No ratings yet"}` : "No tutor profile found; showing this wallet's on-chain offers."}
          </p>
        </div>
        <span className="count-pill">{offers.length} offer{offers.length === 1 ? "" : "s"}</span>
      </header>

      <section>
        <div className="sec-head"><h2>All offers</h2><span className="count-pill">{offers.length}</span></div>
        {offers.length === 0 ? (
          <div className="surface empty-state">
            <span className="empty-icon"><Icon name="inbox" size={20} /></span>
            <strong>No offers yet</strong>
            <p>This tutor has a profile on-chain but has not created any session offers.</p>
          </div>
        ) : (
          <>
            <div className="surface offer-list">
              {pageOffers.map((offer) => {
              const isFuture = offer.scheduledAt > now;
              const status = offer.status === "open" && !isFuture ? "expired" : offer.status;
              return (
                <button className="offer-list-row" type="button" key={offer.address.toBase58()} aria-label={`View offer details: ${offer.topic}`} onClick={() => onOpenOffer(offer)}>
                  <span className={`badge badge-${STATUS_TONE[status] || "neutral"}`}>{status}</span>
                  <span className="offer-list-main">
                    <strong>{offer.topic}</strong>
                    <small>{short(offer.address)}</small>
                  </span>
                  <span className="offer-list-price">{fromUnits(offer.price)} <small>{TOKEN_SYMBOL}</small></span>
                  <span className="offer-list-when"><Icon name="clock" size={14} /> {when(offer.scheduledAt)}</span>
                  <span className="offer-list-arrow" aria-hidden="true">→</span>
                </button>
              );
            })}
            </div>
            {pageCount > 1 && (
              <div className="offer-pagination">
                <p className="muted">Showing {offerPage * pageSize + 1}–{Math.min((offerPage + 1) * pageSize, offers.length)} of {offers.length} offers</p>
                <div>
                  <button className="btn btn-sm" type="button" disabled={offerPage === 0} onClick={() => setOfferPage(offerPage - 1)}>Previous</button>
                  <span className="muted">Page {offerPage + 1} of {pageCount}</span>
                  <button className="btn btn-sm" type="button" disabled={offerPage >= pageCount - 1} onClick={() => setOfferPage(offerPage + 1)}>Next</button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
