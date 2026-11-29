import { useChain } from "../ChainContext.jsx";
import { TOKEN_SYMBOL, addrUrl, txUrl, short } from "../solana/config.js";

export default function Wallet() {
  const { publicKey, solBal, tokenBal, escrow, hist, refresh, loading } = useChain();
  return (
    <>
      <div className="row">
        <h2>Wallet</h2>
        <button className="alt" style={{ width: "auto" }} disabled={loading} onClick={refresh}>{loading ? "Refreshing…" : "Refresh"}</button>
      </div>
      <div className="hero">
        <div>Available</div>
        <div className="num big">{tokenBal} {TOKEN_SYMBOL}</div>
        <div>{escrow} {TOKEN_SYMBOL} in escrow · {solBal.toFixed(3)} SOL for fees</div>
      </div>
      <div className="card">
        <div className="muted">Connected wallet (devnet)</div>
        <a className="sig" href={addrUrl(publicKey.toBase58())} target="_blank" rel="noreferrer">{publicKey.toBase58()}</a>
      </div>
      <div className="card">
        <h3>Activity this session</h3>
        {hist.length === 0 && <p className="muted">Nothing yet. Book or post a session to see your first transaction.</p>}
        {hist.map((h, i) => (
          <div key={i} style={{ marginTop: 12 }}>
            <div className="row"><span>{h.t}</span><span className="num amber">{h.a}</span></div>
            <a className="sig" href={txUrl(h.s)} target="_blank" rel="noreferrer">{short(h.s)} · view on explorer</a>
          </div>
        ))}
      </div>
    </>
  );
}
