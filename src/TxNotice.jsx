import { useChain } from "./ChainContext.jsx";
import { txUrl } from "./solana/config.js";

// Shows the last result or error, with a link to the real transaction.
export default function TxNotice() {
  const { error, liveError, lastTx, busy } = useChain();
  return (
    <>
      {busy && <p className="muted" role="status">Waiting for your wallet and the network…</p>}
      {error && <p className="coral" role="alert">{error}</p>}
      {liveError && <p className="muted" role="status">{liveError}</p>}
      {lastTx && (
        <p className="mint" role="status">
          ✓ {lastTx.label}. <a className="sig" href={txUrl(lastTx.sig)} target="_blank" rel="noreferrer">View transaction</a>
        </p>
      )}
    </>
  );
}
