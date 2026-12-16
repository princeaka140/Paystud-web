import { useState } from "react";
import { updateTutorName } from "../solana/tutorMetadata.js";
import TxNotice from "../TxNotice.jsx";
import { useWallet } from "@solana/wallet-adapter-react";
import { useChain } from "../ChainContext.jsx";
import { TOKEN_SYMBOL, addrUrl, paystudTxPath, short } from "../solana/config.js";
import Icon from "../icons.jsx";

export default function Wallet() {
  const { publicKey, solBal, tokenBal, escrow, hist, refresh, loading, myProfile, act, busy } = useChain();
  const { disconnect } = useWallet();
  const [tutorName, setTutorName] = useState("");
  const [nameError, setNameError] = useState("");
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Your wallet</h1>
          <p className="muted">Your devnet balance pays for tutoring, AI flashcards and simulation labs. Find AI receipts under Previous purchases in each study tool.</p>
        </div>
        <div className="wallet-page-actions">
          <button className="btn" disabled={loading} onClick={refresh}><Icon name="refresh" size={15} /> {loading ? "Refreshing…" : "Refresh"}</button>
          <button className="btn btn-danger" onClick={disconnect}><Icon name="logout" size={15} /> Disconnect wallet</button>
        </div>
      </header>

      <section className="stat-grid stat-grid-3" aria-label="Balances">
        <article className="surface stat">
          <span className="stat-icon tone-blue"><Icon name="wallet" /></span>
          <span className="stat-label">Available</span>
          <strong className="stat-value num">{tokenBal}<small>{TOKEN_SYMBOL}</small></strong>
          <span className="stat-foot">Available for sessions and AI study tools</span>
        </article>
        <article className="surface stat">
          <span className="stat-icon tone-green"><Icon name="lock" /></span>
          <span className="stat-label">In escrow</span>
          <strong className="stat-value num">{escrow}<small>{TOKEN_SYMBOL}</small></strong>
          <span className="stat-foot">Held until you confirm</span>
        </article>
        <article className="surface stat">
          <span className="stat-icon tone-amber"><Icon name="flame" /></span>
          <span className="stat-label">Network fees</span>
          <strong className="stat-value num">{solBal.toFixed(3)}<small>SOL</small></strong>
          <span className="stat-foot">Devnet SOL for transaction fees</span>
        </article>
      </section>

      <TxNotice />
      {myProfile && <section className="surface">
        <div className="surface-head"><h2>Tutor name</h2></div>
        <form className="surface-pad form-stack" onSubmit={async event => {
          event.preventDefault();
          if (!tutorName.trim() || new TextEncoder().encode(tutorName.trim()).length > 32) return setNameError('Enter a name within 32 UTF-8 bytes.');
          setNameError('');
          const signature = await act('Tutor name updated on-chain', '', program => updateTutorName(program, tutorName));
          if (signature) setTutorName('');
        }}>
          <p className="muted">Current name · {myProfile.name}</p>
          <label className="field">New tutor name<input value={tutorName} maxLength={32} onChange={event => setTutorName(event.target.value)} placeholder="Your tutor display name" /></label>
          {nameError && <p className="coral" role="alert">{nameError}</p>}
          <button className="btn btn-primary" type="submit" disabled={busy || !tutorName.trim() || tutorName.trim() === myProfile.name}>Save name on-chain</button>
        </form>
      </section>}
      <section className="surface">
        <div className="surface-head"><h2>Connected wallet</h2><span className="badge badge-amber">Devnet</span></div>
        <div className="surface-pad">
          <a className="sig address-link" href={addrUrl(publicKey.toBase58())} target="_blank" rel="noreferrer">
            {publicKey.toBase58()} <Icon name="external" size={14} />
          </a>
        </div>
      </section>

      <section className="surface">
        <div className="surface-head"><h2>Activity this session</h2><span className="count-pill">{hist.length}</span></div>
        {hist.length === 0 ? (
          <div className="empty-state">
            <span className="empty-icon"><Icon name="inbox" size={20} /></span>
            <strong>Nothing yet</strong>
            <p>Book or post a session to see your first transaction.</p>
          </div>
        ) : (
          <ul className="tx-list">
            {hist.map((h, i) => (
              <li key={i}>
                <div>
                  <strong>{h.t}</strong>
                  <a className="sig" href={paystudTxPath(h.s)}>{short(h.s)} · view on explorer</a>
                </div>
                {h.a && <span className="num tx-amount">{h.a}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
