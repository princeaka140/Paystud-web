import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useChain, nowSec } from "../ChainContext.jsx";
import TxNotice from "../TxNotice.jsx";
import { bookSession, confirmComplete, refund, leaveRating, fetchTutorDetails } from "../solana/program.js";
import Icon from "../icons.jsx";
import { NO_SHOW_WINDOW, TOKEN_SYMBOL, fromUnits, short } from "../solana/config.js";
import { SessionChatButton } from "../SessionChatButton.jsx";
import TutorProfile from "./TutorProfile.jsx";
import OfferDetails from "./OfferDetails.jsx";

const when = (ts) => new Date(ts * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

function TutorLine({ o, profiles, onOpenProfile }) {
  const address = o.tutor.toBase58();
  const profile = profiles[address];
  const name = profile?.name || short(o.tutor);
  return (
    <div className="tutor-line">
      <span className="tutor-avatar" aria-hidden="true">{(name || "?")[0].toUpperCase()}</span>
      <div>
        <button className="tutor-profile-link" type="button" onClick={() => onOpenProfile(address)}>{name}</button>
        <p className="muted">
          {profile ? `${profile.sessions} sessions · ` : ""}
          {profile && profile.ratingCount ? `★ ${profile.rating.toFixed(1)} (${profile.ratingCount})` : "No ratings yet"}
        </p>
      </div>
    </div>
  );
}

const STATUS_TONE = { booked: "blue", delivered: "amber", completed: "green", refunded: "neutral", open: "blue" };

export default function Learn({ setTab, onOpenChat }) {
  const { publicKey, offers, profiles, program, act, busy, refresh, loading } = useChain();
  const [rate, setRate] = useState({});
  const [offerSearch, setOfferSearch] = useState("");
  const [offerPage, setOfferPage] = useState(0);
  const [tutorPage, setTutorPage] = useState(0);
  const [tutorQuery, setTutorQuery] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [selectedTutor, setSelectedTutor] = useState(null);
  const [selectedOffer, setSelectedOffer] = useState(null);
  const now = nowSec();
  const mine = offers.filter((o) => o.student.equals(publicKey));
  const tutorEntries = Object.entries(profiles).sort(([, a], [, b]) => (a.name || "").localeCompare(b.name || ""));
  const allOffers = offers.filter((offer) => {
    const text = `${offer.topic} ${profiles[offer.tutor.toBase58()]?.name || ""} ${offer.tutor.toBase58()} ${offer.status}`.toLowerCase();
    return text.includes(offerSearch.trim().toLowerCase());
  });
  const pageSize = 25;
  const pageOffers = allOffers.slice(offerPage * pageSize, (offerPage + 1) * pageSize);
  const pageCount = Math.ceil(allOffers.length / pageSize);
  const pageTutors = tutorEntries.slice(tutorPage * pageSize, (tutorPage + 1) * pageSize);
  const tutorPageCount = Math.ceil(tutorEntries.length / pageSize);
  const selectedTutorAddress = selectedTutor?.address;

  useEffect(() => {
    if (!selectedOffer) return;
    const updatedOffer = offers.find((offer) => offer.address.equals(selectedOffer.address));
    if (updatedOffer && updatedOffer !== selectedOffer) setSelectedOffer(updatedOffer);
  }, [offers, selectedOffer]);

  useEffect(() => {
    if (!selectedTutorAddress) return;
    const liveOffers = offers.filter((offer) => offer.tutor.toBase58() === selectedTutorAddress);
    setSelectedTutor((current) => current && ({
      ...current,
      profile: profiles[current.address] || current.profile,
      offers: liveOffers.length ? liveOffers : current.offers,
    }));
  }, [offers, profiles, selectedTutorAddress]);

  useEffect(() => {
    if (pageCount > 0 && offerPage >= pageCount) setOfferPage(pageCount - 1);
  }, [offerPage, pageCount]);

  useEffect(() => {
    if (tutorPageCount > 0 && tutorPage >= tutorPageCount) setTutorPage(tutorPageCount - 1);
  }, [tutorPage, tutorPageCount]);

  const book = (o) => act("Session booked, payment locked in escrow", "−" + fromUnits(o.price), (p) => bookSession(p, o));

  const openTutorProfile = async (address) => {
    setSelectedOffer(null);
    setLookupError("");
    setLookingUp(true);
    try {
      const { profile, offers: tutorOffers } = await fetchTutorDetails(program, new PublicKey(address));
      if (!profile && tutorOffers.length === 0) {
        setSelectedTutor(null);
        setLookupError("No tutor profile or offers were found for that wallet on devnet.");
        return;
      }
      setSelectedTutor({ address, profile, offers: tutorOffers });
    } catch (error) {
      setSelectedTutor(null);
      setLookupError(`Couldn't fetch this tutor from devnet. ${error?.message || String(error)}`);
    } finally {
      setLookingUp(false);
    }
  };

  const lookupTutor = (event) => {
    event.preventDefault();
    let address;
    try {
      address = new PublicKey(tutorQuery.trim()).toBase58();
    } catch {
      setSelectedTutor(null);
      setLookupError("Enter a valid Solana wallet address.");
      return;
    }
    openTutorProfile(address);
  };

  if (selectedOffer) {
    return (
      <OfferDetails
        offer={selectedOffer}
        profiles={profiles}
        publicKey={publicKey}
        busy={busy}
        book={book}
        setTab={setTab}
        onBack={() => setSelectedOffer(null)}
        onOpenTutor={openTutorProfile}
      />
    );
  }

  if (selectedTutor) {
    return (
      <TutorProfile
        address={selectedTutor.address}
        profile={selectedTutor.profile}
        offers={selectedTutor.offers}
        onBack={() => setSelectedTutor(null)}
        onOpenOffer={setSelectedOffer}
      />
    );
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">TUTORING</p>
          <h1>Find a tutor</h1>
          <p className="muted">
            Browse every on-chain offer. Future open offers can be booked; past and active offers remain visible for context.
            Your {TOKEN_SYMBOL} stays locked in escrow until you confirm the session.
          </p>
          <p className="muted">Tutor profiles and offers update live from Solana devnet; automatic refresh backs up live notifications.</p>
        </div>
        <button className="btn" disabled={loading} onClick={refresh}><Icon name="refresh" size={15} /> {loading ? "Refreshing…" : "Refresh"}</button>
      </header>
      <TxNotice />

      <section>
        <div className="sec-head"><h2>All on-chain offers</h2><span className="count-pill">{allOffers.length}</span></div>
        <label className="field-label" htmlFor="offer-search">Search offers</label>
        <input id="offer-search" type="search" value={offerSearch} onChange={(event) => {
          setOfferSearch(event.target.value);
          setOfferPage(0);
        }} placeholder="Search by topic, tutor, wallet, or status" />
        {allOffers.length === 0 ? (
          <div className="surface empty-state">
            <span className="empty-icon"><Icon name="inbox" size={20} /></span>
            <strong>{offers.length ? "No offers match your search" : "No offers loaded"}</strong>
            <p>{offers.length ? "Try another topic, tutor name, wallet address, or status." : "Refresh to retry the on-chain offer lookup. RPC errors are shown above."}</p>
          </div>
        ) : (
          <>
            <div className="surface offer-list">
              {pageOffers.map((o) => {
                const isFuture = o.scheduledAt > now;
                const status = o.status === "open" && !isFuture ? "expired" : o.status;
                const profile = profiles[o.tutor.toBase58()];
                return (
                  <button className="offer-list-row" type="button" key={o.address.toBase58()} aria-label={`View offer details: ${o.topic}`} onClick={() => setSelectedOffer(o)}>
                    <span className={`badge badge-${STATUS_TONE[status] || "neutral"}`}>{status}</span>
                    <span className="offer-list-main">
                      <strong>{o.topic}</strong>
                      <small>{profile ? `${profile.name} · ${short(o.tutor)}` : short(o.tutor)}</small>
                    </span>
                    <span className="offer-list-price">{fromUnits(o.price)} <small>{TOKEN_SYMBOL}</small></span>
                    <span className="offer-list-when"><Icon name="clock" size={14} /> {when(o.scheduledAt)}</span>
                    <span className="offer-list-arrow" aria-hidden="true">→</span>
                  </button>
                );
              })}
            </div>
            {pageCount > 1 && (
              <div className="offer-pagination">
                <p className="muted">Showing {offerPage * pageSize + 1}–{Math.min((offerPage + 1) * pageSize, allOffers.length)} of {allOffers.length} offers</p>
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

      <section>
        <div className="sec-head"><h2>Tutor profiles on-chain</h2><span className="count-pill">{tutorEntries.length}</span></div>
        <form className="tutor-lookup" onSubmit={lookupTutor}>
          <div>
            <label className="field-label" htmlFor="tutor-wallet">Look up a tutor by wallet address</label>
            <input id="tutor-wallet" value={tutorQuery} onChange={(event) => setTutorQuery(event.target.value)} placeholder="Paste a Solana wallet address" />
          </div>
          <button className="btn btn-primary" type="submit" disabled={lookingUp || !tutorQuery.trim()}>
            {lookingUp ? "Fetching…" : "Fetch tutor"}
          </button>
        </form>
        {lookupError && <p className="lookup-error" role="alert">{lookupError}</p>}
        {tutorEntries.length === 0 ? (
          <div className="surface empty-state">
            <span className="empty-icon"><Icon name="users" size={20} /></span>
            <strong>{loading ? "Loading tutor profiles…" : "No tutor profiles loaded"}</strong>
            <p>{loading ? "Connecting to Solana devnet…" : "Refresh to retry the on-chain profile lookup. RPC errors are shown above."}</p>
          </div>
        ) : (
          <>
            <div className="surface offer-list">
              {pageTutors.map(([address, profile]) => (
                <button className="offer-list-row" key={address} type="button" aria-label={`View tutor profile: ${profile.name || short(address)}`} onClick={() => openTutorProfile(address)}>
                  <span className="badge badge-blue">Tutor</span>
                  <span className="offer-list-main">
                    <strong>{profile.name || "Unnamed tutor"}</strong>
                    <small>{short(address)}</small>
                  </span>
                  <span className="offer-list-price">{profile.sessions} <small>sessions</small></span>
                  <span className="offer-list-when">{profile.ratingCount ? `★ ${profile.rating.toFixed(1)} (${profile.ratingCount})` : "No ratings yet"}</span>
                  <span className="offer-list-arrow" aria-hidden="true">→</span>
                </button>
              ))}
            </div>
            {tutorPageCount > 1 && (
              <div className="offer-pagination">
                <p className="muted">Showing {tutorPage * pageSize + 1}–{Math.min((tutorPage + 1) * pageSize, tutorEntries.length)} of {tutorEntries.length} tutors</p>
                <div>
                  <button className="btn btn-sm" type="button" disabled={tutorPage === 0} onClick={() => setTutorPage(tutorPage - 1)}>Previous</button>
                  <span className="muted">Page {tutorPage + 1} of {tutorPageCount}</span>
                  <button className="btn btn-sm" type="button" disabled={tutorPage >= tutorPageCount - 1} onClick={() => setTutorPage(tutorPage + 1)}>Next</button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <section>
        <div className="sec-head"><h2>My sessions</h2><span className="count-pill">{mine.length}</span></div>
        {mine.length === 0 ? (
          <div className="surface empty-state">
            <span className="empty-icon"><Icon name="calendar" size={20} /></span>
            <strong>Nothing booked yet</strong>
            <p>Sessions you book will show up here.</p>
          </div>
        ) : (
          <div className="offer-grid">
            {mine.map((o) => {
              const started = now >= o.scheduledAt;
              const noShow = now >= o.scheduledAt + NO_SHOW_WINDOW;
              return (
                <article className="surface offer-card" key={o.address.toBase58()}>
                  <div className="offer-top">
                    <TutorLine o={o} profiles={profiles} onOpenProfile={openTutorProfile} />
                    <span className={`badge badge-${STATUS_TONE[o.status] || "neutral"}`}>{o.status}</span>
                  </div>
                  <p className="offer-topic">“{o.topic}”</p>
                  <div className="offer-meta">
                    <span className="offer-price num">{fromUnits(o.price)} <small>{TOKEN_SYMBOL}</small></span>
                    <span className="offer-when"><Icon name="clock" size={14} /> {when(o.scheduledAt)}</span>
                  </div>

                  {(o.status === "booked" || o.status === "delivered") && (
                    <div className="offer-actions">
                      {(o.status === "delivered" || started) && (
                        <button className="btn btn-success btn-block" disabled={busy} onClick={() => act("Payment released to the tutor", "−0", (p) => confirmComplete(p, o))}>
                          Confirm session and release payment
                        </button>
                      )}
                      {o.status === "booked" && !started && (
                        <button className="btn btn-danger btn-block" disabled={busy} onClick={() => act("Session cancelled, refunded in full", "+" + fromUnits(o.price), (p) => refund(p, o))}>
                          Cancel and refund
                        </button>
                      )}
                      {o.status === "booked" && noShow && (
                        <button className="btn btn-danger btn-block" disabled={busy} onClick={() => act("Refunded after tutor no-show", "+" + fromUnits(o.price), (p) => refund(p, o))}>
                          Tutor didn’t show up: reclaim funds
                        </button>
                      )}
                      {o.status === "booked" && started && !noShow && (
                        <p className="muted">If the tutor doesn’t show up, you can reclaim your funds 24 hours after the start time.</p>
                      )}
                      {o.status === "delivered" && (
                        <p className="muted">The tutor marked this delivered. Confirm within 72 hours, or they can claim payment.</p>
                      )}
                    </div>
                  )}

                  {o.status === "completed" && !o.rated && (
                    <div className="offer-actions">
                      <p className="rate-prompt">How was {profiles[o.tutor.toBase58()]?.name || "your tutor"}?</p>
                      <div className="rate-row">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button key={n} className={`btn btn-sm${rate[o.address.toBase58()] === n ? " btn-primary" : ""}`}
                            onClick={() => setRate({ ...rate, [o.address.toBase58()]: n })}>{n}★</button>
                        ))}
                      </div>
                      <button className="btn btn-primary btn-block" disabled={busy || !rate[o.address.toBase58()]}
                        onClick={() => act("Rating saved on-chain", "", (p) => leaveRating(p, o, rate[o.address.toBase58()]))}>
                        Submit rating
                      </button>
                    </div>
                  )}
                  {o.status === "completed" && o.rated && <p className="mint">Completed and rated. Thank you!</p>}
                  {o.status === "refunded" && <p className="muted">Refunded.</p>}
                  {["booked", "delivered", "completed"].includes(o.status) && (
                    <SessionChatButton offerAddress={o.address.toBase58()} label="Message tutor" onOpenChat={onOpenChat} />
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
