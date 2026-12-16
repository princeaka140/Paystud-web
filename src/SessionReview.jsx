import { useState } from 'react';
import { useChain, nowSec } from './ChainContext.jsx';
import { confirmComplete, leaveRating } from './solana/program.js';
import { fromUnits, TOKEN_SYMBOL } from './solana/config.js';
import Icon from './icons.jsx';

export default function SessionReview({ offer, allowCompletion = true }) {
  const { publicKey, profiles, act, busy } = useChain();
  const [stars, setStars] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [completed, setCompleted] = useState(false);
  const [rated, setRated] = useState(false);
  if (!publicKey || !offer.student.equals(publicKey)) return null;
  const done = offer.status === 'completed' || completed;
  const canComplete = ['booked', 'delivered'].includes(offer.status) && (offer.status === 'delivered' || nowSec() >= offer.scheduledAt);
  if (!done && (!allowCompletion || !canComplete)) return null;
  const tutor = profiles?.[offer.tutor.toBase58()]?.name || 'your tutor';
  return <section className="session-review" aria-label="Session completion and rating">
    {!done ? <><div><Icon name="check" size={19} /><strong>Finished your session?</strong></div><p>Confirm completion to release {fromUnits(offer.price)} {TOKEN_SYMBOL} and leave a rating for {tutor}.</p><button className="btn btn-primary" type="button" disabled={busy} onClick={async () => {
      const signature = await act('Session completed. You can now rate your tutor.', '', program => confirmComplete(program, offer));
      if (signature) setCompleted(true);
    }}>Complete session and rate tutor</button></> : offer.rated || rated ? <p className="mint"><Icon name="check" size={17} />Your rating is saved on-chain. Thank you!</p> : <>
      <strong>How was your session with {tutor}?</strong>
      <p>Your rating is saved on-chain and contributes to this tutor’s public rating.</p>
      <div className="rating-stars" role="group" aria-label="Choose a star rating" onMouseLeave={() => setHovered(0)}>{[1, 2, 3, 4, 5].map(value => <button key={value} type="button" aria-label={`${value} ${value === 1 ? 'star' : 'stars'}`} aria-pressed={stars === value} disabled={busy} className={value <= (hovered || stars) ? 'is-selected' : ''} onMouseEnter={() => setHovered(value)} onFocus={() => setHovered(value)} onBlur={() => setHovered(0)} onClick={() => setStars(value)}><Icon name="star" size={27} /></button>)}</div>
      <button className="btn btn-primary" type="button" disabled={busy || !stars} onClick={async () => {
        const signature = await act('Rating saved on-chain', '', program => leaveRating(program, offer, stars));
        if (signature) setRated(true);
      }}>{busy ? 'Saving…' : 'Submit rating'}</button>
    </>}
  </section>;
}