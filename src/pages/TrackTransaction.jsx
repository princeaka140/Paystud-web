import { useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useChain } from "../ChainContext.jsx";
import { fetchOfferAtAddress, isOfferAccountData } from "../solana/program.js";
import { PROGRAM_ID, TOKEN_SYMBOL, fromUnits, short } from "../solana/config.js";
import TxNotice from "../TxNotice.jsx";

function getTransactionKeys(transaction) {
  const message = transaction.transaction.message;
  const staticKeys = message.staticAccountKeys || message.accountKeys || [];
  const loaded = transaction.meta?.loadedAddresses;
  const keys = [...staticKeys, ...(loaded?.writable || []), ...(loaded?.readonly || [])];
  return [...new Map(keys.map((key) => [key.toBase58(), key])).values()];
}

export default function TrackTransaction() {
  const { connection } = useConnection();
  const { program } = useChain();
  const [signature, setSignature] = useState("");
  const [result, setResult] = useState(null);
  const [offers, setOffers] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const track = async (event) => {
    event.preventDefault();
    const query = signature.trim();
    if (!query) {
      setError("Enter a Solana transaction signature.");
      return;
    }

    setLoading(true);
    setError("");
    setResult(null);
    setOffers([]);
    try {
      const transaction = await connection.getTransaction(query, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });
      if (!transaction) {
        setError("Transaction not found on Solana devnet. Check the signature and cluster, then try again.");
        return;
      }

      setResult(transaction);
      const keys = getTransactionKeys(transaction);
      const accountInfos = [];
      for (let index = 0; index < keys.length; index += 100) {
        const batch = await connection.getMultipleAccountsInfo(keys.slice(index, index + 100), "confirmed");
        accountInfos.push(...batch);
      }
      const offerAddresses = keys.filter((key, index) => {
        const account = accountInfos[index];
        return account?.owner.equals(PROGRAM_ID) && isOfferAccountData(account.data);
      });
      const foundOffers = await Promise.all(offerAddresses.map((address) => fetchOfferAtAddress(program, address)));
      setOffers(foundOffers);
    } catch (requestError) {
      setResult(null);
      setOffers([]);
      setError(`Couldn't fetch this transaction from devnet. ${requestError?.message || String(requestError)}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">ON-CHAIN LOOKUP</p>
          <h1>Track a transaction</h1>
          <p className="muted">Search a Solana transaction signature to check its devnet status and find any PayStud offers it created or updated.</p>
        </div>
      </header>
      <TxNotice />

      <section className="surface transaction-search">
        <form onSubmit={track}>
          <label className="field-label" htmlFor="transaction-signature">Transaction signature</label>
          <textarea
            id="transaction-signature"
            className="signature-input"
            rows={3}
            value={signature}
            onChange={(event) => setSignature(event.target.value)}
            placeholder="Paste the full Solana transaction signature"
            spellCheck="false"
          />
          <button className="btn btn-primary btn-block" type="submit" disabled={loading || !signature.trim()}>
            {loading ? "Searching devnet…" : "Track transaction"}
          </button>
        </form>
        {error && <p className="lookup-error" role="alert">{error}</p>}
      </section>

      {result && (
        <section>
          <div className="sec-head"><h2>Transaction details</h2></div>
          <div className="surface transaction-result">
            <div className="offer-top">
              <strong className={result.meta?.err ? "coral" : "mint"}>{result.meta?.err ? "Failed" : "Confirmed"}</strong>
              <a className="btn btn-sm" href={`https://explorer.solana.com/tx/${encodeURIComponent(signature.trim())}?cluster=devnet`} target="_blank" rel="noreferrer">Open in Solana Explorer ↗</a>
            </div>
            <dl className="transaction-meta">
              <div><dt>Signature</dt><dd className="sig">{signature.trim()}</dd></div>
              <div><dt>Slot</dt><dd>{result.slot.toLocaleString()}</dd></div>
              <div><dt>Time</dt><dd>{result.blockTime ? new Date(result.blockTime * 1000).toLocaleString() : "Unavailable"}</dd></div>
              <div><dt>Fee</dt><dd>{result.meta ? `${(result.meta.fee / 1_000_000_000).toFixed(6)} SOL` : "Unavailable"}</dd></div>
            </dl>
            {result.meta?.err && <pre className="transaction-logs">{JSON.stringify(result.meta.err, null, 2)}</pre>}
          </div>

          <div className="sec-head transaction-offers-head"><h2>Related PayStud offers</h2><span className="count-pill">{offers.length}</span></div>
          {offers.length === 0 ? (
            <div className="surface empty-state">
              <strong>No PayStud offer account found in this transaction</strong>
              <p>The transaction exists, but it does not appear to create or update a tutoring offer.</p>
            </div>
          ) : (
            <div className="offer-grid">
              {offers.map((offer) => (
                <article className="surface offer-card" key={offer.address.toBase58()}>
                  <div className="offer-top">
                    <strong>{offer.status}</strong>
                    <span className="muted">{short(offer.address)}</span>
                  </div>
                  <p className="offer-topic">“{offer.topic}”</p>
                  <div className="offer-meta">
                    <span className="offer-price num">{fromUnits(offer.price)} <small>{TOKEN_SYMBOL}</small></span>
                    <span className="muted">Tutor {short(offer.tutor)}</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
