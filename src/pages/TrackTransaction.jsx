import { useState } from 'react';
import { paystudTxPath } from '../solana/config.js';
import Icon from '../icons.jsx';
export default function TrackTransaction() {
  const [signature, setSignature] = useState('');
  const [error, setError] = useState('');
  function track(event) {
    event.preventDefault();
    const value = signature.trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value)) {
      setError('Enter the full Solana transaction signature.');
      return;
    }
    window.location.assign(paystudTxPath(value));
  }
  return <div className="page">
    <header className="page-head">
      <div>
        <h1>Track a transaction</h1>
        <p className="muted">Look up a receipt and its full details in PayStud Explorer.</p>
      </div>
    </header>
    <section className="surface transaction-search">
      <form onSubmit={track}>
        <label className="field-label" htmlFor="transaction-signature">Transaction signature</label>
        <textarea id="transaction-signature" className="signature-input" rows={3} value={signature} onChange={event => setSignature(event.target.value)} placeholder="Paste the full Solana transaction signature" spellCheck="false" />
        <button className="btn btn-primary btn-block" type="submit" disabled={!signature.trim()}>Track in PayStud Explorer<Icon name="arrowUpRight" size={16} /></button>
      </form>
      {error && <p className="lookup-error" role="alert">
        {error}
      </p>}
    </section>
  </div>;
}
