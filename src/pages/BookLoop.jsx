import { useEffect, useRef, useState } from 'react';
import { useChain, nowSec } from '../ChainContext.jsx';
import { BOOK_TOPIC_PREFIX, MIN_BOOK_PRICE, MIN_BOOK_PRICE_UNITS } from '../../shared/bookLoop.js';
import { giveBook, readBookDetails } from '../solana/bookLoop.js';
import { bookSession, cancelOffer, markDelivered, confirmComplete, refund, claimAfterTimeout } from '../solana/program.js';
import { PAYMENT_MINT, TOKEN_SYMBOL, NO_SHOW_WINDOW, REVIEW_WINDOW, fromUnits, short, addrUrl } from '../solana/config.js';
import { SessionChatButton } from '../SessionChatButton.jsx';
import TxNotice from '../TxNotice.jsx';
import Icon from '../icons.jsx';

const localTime = timestamp => {
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const newDraft = () => ({ title: '', author: '', subject: '', condition: 'Good', campus: '', notes: '', minimum: true, price: '1', when: localTime(Date.now() + 86400000) });
const when = timestamp => new Date(timestamp * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const statusLabels = { open: 'Available', booked: 'Reserved', delivered: 'Handed over', completed: 'Completed', refunded: 'Refunded' };

export default function BookLoop({ active = true, onOpenChat }) {
  const { publicKey, myProfile, bookOffers = [], profiles = {}, readProgram, act, busy, refresh, loading } = useChain();
  const [view, setView] = useState('available');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState(newDraft);
  const [details, setDetails] = useState({});
  const [detailsError, setDetailsError] = useState('');
  const [formError, setFormError] = useState('');
  const [revision, setRevision] = useState(0);
  const [limit, setLimit] = useState(25);
  const [clock, setClock] = useState(nowSec);
  const working = useRef(false);
  const wallet = publicKey?.toBase58() || '';

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setClock(nowSec()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setDetailsError('');
    async function loadDetails() {
      for (let offset = 0; offset < bookOffers.length; offset += 4) {
        if (cancelled) return;
        const batch = await Promise.allSettled(bookOffers.slice(offset, offset + 4).map(async offer => {
          const book = await readBookDetails(readProgram.provider.connection, offer);
          return [offer.address.toBase58(), book];
        }));
        if (cancelled) return;
        const loaded = batch.filter(result => result.status === 'fulfilled' && result.value[1]).map(result => result.value);
        if (loaded.length) setDetails(previous => ({ ...previous, ...Object.fromEntries(loaded) }));
        if (batch.some(result => result.status === 'rejected' || !result.value?.[1])) {
          setDetailsError('Some book details could not be loaded from devnet transaction history. Refresh to retry.');
        }
      }
    }
    loadDetails();
    return () => { cancelled = true; };
  }, [active, bookOffers, readProgram, revision]);

  async function perform(label, amount, action, onSuccess) {
    if (working.current || busy) return;
    if (!publicKey) { setFormError('Connect your wallet to continue.'); return; }
    working.current = true;
    setFormError('');
    try {
      const signature = await act(label, amount, action);
      if (signature) onSuccess?.();
    } finally {
      working.current = false;
    }
  }

  function publish(event) {
    event.preventDefault();
    perform('Book listing published', '', program => giveBook(program, draft, myProfile?.name || short(wallet)), () => {
      setDraft(newDraft());
      setCreating(false);
      setView('mine');
      setLimit(25);
    });
  }

  function changeView(next) {
    setView(next);
    setLimit(25);
  }

  const matching = bookOffers.filter(offer => {
    if (!offer.mint.equals(PAYMENT_MINT)) return false;
    if (view === 'mine' && offer.tutor.toBase58() !== wallet) return false;
    if (view === 'requests' && offer.student.toBase58() !== wallet) return false;
    if (view === 'available' && (offer.status !== 'open' || offer.scheduledAt <= clock)) return false;
    const book = details[offer.address.toBase58()];
    return [offer.topic, book?.author, book?.subject, book?.campus].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  });

  return <div className="page opportunities-page">
    <header className="page-head">
      <div><h1>Book Loop</h1><p className="muted">Pass a used book to another student. Choose a minimum contribution or set your price.</p></div>
      <button className="btn btn-primary" type="button" disabled={busy} onClick={() => setCreating(!creating)}><Icon name="plus" size={16} />{creating ? 'Close form' : 'List a book'}</button>
    </header>
    <TxNotice />
    {formError && <p className="coral" role="alert">{formError}</p>}
    {creating && <form className="surface opportunity-form" onSubmit={publish}>
      <h2>Give your book a new reader</h2>
      <div className="opportunity-fields">
        <label>Book title<input required name="title" maxLength={55} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>Author or edition<input maxLength={60} value={draft.author} onChange={event => setDraft({ ...draft, author: event.target.value })} /></label>
        <label>Subject or course<input name="subject" maxLength={50} value={draft.subject} onChange={event => setDraft({ ...draft, subject: event.target.value })} /></label>
        <label>Condition<select value={draft.condition} onChange={event => setDraft({ ...draft, condition: event.target.value })}><option>Like new</option><option>Good</option><option>Well used</option></select></label>
        <label>Campus or pickup area<input required name="campus" maxLength={70} value={draft.campus} onChange={event => setDraft({ ...draft, campus: event.target.value })} /></label>
        <label>Pickup time<input required name="when" type="datetime-local" value={draft.when} onChange={event => setDraft({ ...draft, when: event.target.value })} /></label>
        <label>Pricing<select name="pricing" value={draft.minimum ? 'minimum' : 'custom'} onChange={event => setDraft({ ...draft, minimum: event.target.value === 'minimum' })}>
          <option value="minimum">Minimum contribution · {MIN_BOOK_PRICE} USDC</option><option value="custom">Set my price</option>
        </select></label>
        {!draft.minimum && <label>Price (USDC)<input required name="price" type="number" min={MIN_BOOK_PRICE} step="0.000001" value={draft.price} onChange={event => setDraft({ ...draft, price: event.target.value })} /></label>}
        <label className="field-wide">Book and pickup notes<textarea maxLength={100} value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} /></label>
      </div>
      <p className="muted">The recipient reserves before the pickup time and pays into escrow. You receive the amount when they confirm receipt. Listing details are public on the blockchain. Your wallet also pays devnet SOL for network fees and account creation.</p>
      <button className="btn btn-primary" type="submit" disabled={busy || !publicKey}>{busy ? 'Publishing…' : 'Publish book listing'}</button>
    </form>}
    <div className="opportunity-toolbar">
      <div className="opportunity-tabs" role="group" aria-label="Book Loop views">{[['available', 'Find books'], ['mine', 'My listings'], ['requests', 'My reservations']].map(([key, label]) =>
        <button key={key} className="btn" type="button" aria-pressed={view === key} disabled={busy} onClick={() => changeView(key)}>{label}</button>)}</div>
      <input aria-label="Search books" type="search" value={search} maxLength={160} onChange={event => { setSearch(event.target.value); setLimit(25); }} placeholder="Title, subject, campus…" />
      <button className="btn btn-sm" type="button" disabled={loading || busy} onClick={() => { refresh(); setRevision(value => value + 1); }}><Icon name="refresh" size={14} />Refresh</button>
    </div>
    {detailsError && <p className="muted" role="status">{detailsError}</p>}
    {view !== 'available' && !publicKey && <p className="muted">Connect your wallet to see your listings and reservations.</p>}
    {loading && <p className="muted" role="status">Loading Book Loop…</p>}
    <div className="opportunity-grid">{matching.slice(0, limit).map(offer => {
      const address = offer.address.toBase58();
      const book = details[address];
      const title = offer.topic.slice(BOOK_TOPIC_PREFIX.length);
      const giver = offer.tutor.toBase58() === wallet;
      const reader = offer.student.toBase58() === wallet;
      const reserved = offer.status === 'booked' || offer.status === 'delivered';
      const price = fromUnits(offer.price);
      return <article className="surface opportunity-card" key={address}>
        <div className="opportunity-card-top"><span className="tile-icon tone-blue"><Icon name="book" size={24} /></span><span className="badge">{offer.status === 'open' && offer.scheduledAt <= clock ? 'Expired' : statusLabels[offer.status]}</span></div>
        <div>{book?.subject && <p className="eyebrow">{book.subject}</p>}<h2>{title}</h2>{book?.author && <p className="muted">{book.author}</p>}</div>
        <p className="bounty-reward">{price} <small>{TOKEN_SYMBOL}</small></p>
        {offer.price === MIN_BOOK_PRICE_UNITS && <p className="muted">Minimum contribution</p>}
        <dl className="opportunity-details">
          {book && <><div><dt>Condition</dt><dd>{book.condition}</dd></div><div><dt>Pickup</dt><dd>{book.campus}</dd></div></>}
          <div><dt>Pickup time</dt><dd>{when(offer.scheduledAt)}</dd></div>
          <div><dt>Giver</dt><dd>{profiles[offer.tutor.toBase58()]?.name || short(offer.tutor)}</dd></div>
          {giver && reserved && <div><dt>Recipient</dt><dd>{profiles[offer.student.toBase58()]?.name || short(offer.student)}</dd></div>}
        </dl>
        {book?.notes && <p className="opportunity-copy">{book.notes}</p>}
        <div className="opportunity-actions">
          {giver && offer.status === 'open' && <button className="btn" type="button" disabled={busy} onClick={() => perform('Book listing withdrawn', '', program => cancelOffer(program, offer))}>Withdraw listing</button>}
          {!giver && offer.status === 'open' && offer.scheduledAt > clock && <button className="btn btn-primary" type="button" disabled={busy || !publicKey} onClick={() => perform('Book reserved with payment in escrow', '−' + price, program => bookSession(program, offer), () => changeView('requests'))}>Reserve for {price} {TOKEN_SYMBOL}</button>}
          {giver && offer.status === 'booked' && <button className="btn btn-primary" type="button" disabled={busy || clock < offer.scheduledAt} onClick={() => perform('Book marked handed over', '', program => markDelivered(program, offer))}>Mark book handed over</button>}
          {reader && reserved && <button className="btn btn-primary" type="button" disabled={busy} onClick={() => perform('Book received and payment released to giver', '', program => confirmComplete(program, offer))}>Confirm receipt · release {price} {TOKEN_SYMBOL}</button>}
          {giver && reserved && <button className="btn" type="button" disabled={busy} onClick={() => perform('Book payment refunded', '', program => refund(program, offer))}>Refund recipient</button>}
          {reader && offer.status === 'booked' && (clock < offer.scheduledAt || clock >= offer.scheduledAt + NO_SHOW_WINDOW) && <button className="btn" type="button" disabled={busy} onClick={() => perform('Book reservation refunded', '', program => refund(program, offer))}>Cancel and refund</button>}
          {giver && offer.status === 'delivered' && clock >= offer.deliveredAt + REVIEW_WINDOW && <button className="btn" type="button" disabled={busy} onClick={() => perform('Book payment claimed after review window', '', program => claimAfterTimeout(program, offer))}>Claim payment after 72 hours</button>}
          {(giver || reader) && offer.status !== 'open' && <SessionChatButton offerAddress={address} label="Pickup chat" onOpenChat={onOpenChat} />}
          <a className="text-btn" href={addrUrl(address)} target="_blank" rel="noreferrer">View in PayStud Explorer ↗</a>
        </div>
        {giver && offer.status === 'booked' && clock < offer.scheduledAt && <p className="muted">Handoff confirmation opens at the pickup time. The recipient can confirm receipt earlier.</p>}
        {reader && reserved && <p className="muted">Confirm receipt after collecting the book to release your payment to the giver.</p>}
        {reader && offer.status === 'booked' && clock >= offer.scheduledAt && clock < offer.scheduledAt + NO_SHOW_WINDOW && <p className="muted">If the giver misses pickup, you can reclaim payment after {when(offer.scheduledAt + NO_SHOW_WINDOW)}. The giver can refund you at any time.</p>}
        {offer.status === 'delivered' && (reader || giver) && <p className="muted">The giver can claim payment after {when(offer.deliveredAt + REVIEW_WINDOW)} if receipt is still unconfirmed.</p>}
      </article>;
    })}</div>
    {!loading && !matching.length && <div className="surface empty-state"><span className="empty-icon"><Icon name="book" size={24} /></span><strong>{view === 'mine' ? 'Your books can help another student' : view === 'requests' ? 'No book reservations yet' : 'No books found'}</strong><p>{view === 'mine' ? 'List a book you are ready to pass on.' : 'Try another search or check back for new listings.'}</p></div>}
    {matching.length > limit && <button className="btn" type="button" onClick={() => setLimit(value => value + 25)}>Load more</button>}
  </div>;
}
