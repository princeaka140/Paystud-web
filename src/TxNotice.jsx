import { useChain } from "./ChainContext.jsx";
import { paystudTxPath } from "./solana/config.js";

// Shows the last result or error, with a link to the real transaction.
export default function TxNotice() {
  const { error, liveError, lastTx, busy, setError, setLiveError, clearLastTx } = useChain();
  return (
    <div className="tx-notice-stack" aria-live="polite">
      {busy && <div className="tx-notice is-pending" role="status"><span>Waiting for your wallet and the network…</span></div>}
      {error && (
        <div className="tx-notice is-error" role="alert">
          <span>{error}</span>
          <button className="tx-notice-dismiss" type="button" aria-label="Dismiss error" onClick={() => setError("")}>×</button>
        </div>
      )}
      {liveError && (
        <div className="tx-notice is-info" role="status">
          <span>{liveError}</span>
          <button className="tx-notice-dismiss" type="button" aria-label="Dismiss notice" onClick={() => setLiveError("")}>×</button>
        </div>
      )}
      {lastTx && (
        <div className="tx-notice is-success" role="status">
          <span>✓ {lastTx.label}. <a className="sig" href={paystudTxPath(lastTx.sig)}>View transaction</a></span>
          <button className="tx-notice-dismiss" type="button" aria-label="Dismiss success message" onClick={clearLastTx}>×</button>
        </div>
      )}
    </div>
  );
}
