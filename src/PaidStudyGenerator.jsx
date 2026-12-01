import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import Icon from "./icons.jsx";
import { approveStudyPayment, studyRequest, studySession } from "./api.js";
import { formatMicros, STUDY_NETWORK } from "../shared/studyPayment.js";
import { STUDY_FUNCTION_MS, STUDY_RECEIPT_GRACE_MS } from "../shared/studyTiming.js";
import { TOKEN_SYMBOL, txUrl } from "./solana/config.js";

const tools = {
  flashcards: { title: "Generate a flashcard deck", label: "Study topic or notes", placeholder: "Try Newton’s laws of motion, or paste notes from class." },
  simulation: { title: "Create a simulation or quiz", label: "What would you like to explore?", placeholder: "Simulate a tide pool as the water level changes, or make a five-question quiz on moon phases." },
};
const pending = order => order && ["submitted","running","settling"].includes(order.status);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function StudyCharge({ receipt }) {
  if (!receipt?.settlement?.finalized) return null;
  const { chargedMicros, refundMicros, signature } = receipt.settlement;
  const symbol = receipt.quote.symbol;
  return <p className="muted" role="status">Charged {formatMicros(chargedMicros)} {symbol} · Returned {formatMicros(refundMicros)} {symbol} to your wallet.{" "}
    <a href={txUrl(signature)} target="_blank" rel="noreferrer">View settlement ↗</a></p>;
}

function RetryGeneration({ order, tool, busy, onRetry }) {
  const [notes, setNotes] = useState(order.retryInput);
  return (
    <form onSubmit={event => { event.preventDefault(); onRetry(notes); }}>
      <label className="study-field-label" htmlFor={`retry-${order.id}`}>{tool.label}</label>
      <textarea id={`retry-${order.id}`} value={notes} disabled={busy}
        onChange={event => setNotes(event.target.value)} placeholder={tool.placeholder} />
      <p className="muted">You can update the material for one more attempt on this payment.</p>
      <button type="submit" className="btn btn-primary" disabled={busy || !notes.trim()}>
        Generate with this payment
      </button>
    </form>
  );
}

export default function PaidStudyGenerator({ kind, onResult }) {
  const wallet = useWallet();
  const owner = wallet.publicKey?.toBase58();
  const storageKey = `paystud-ai-pending:${owner}:${kind}`;
  const tool = tools[kind];
  const [input, setInput] = useState("");
  const [order, setOrder] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [savedId, setSavedId] = useState(() => localStorage.getItem(storageKey));
  const alive = useRef(false);
  const working = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  function remember(id) {
    if (id) localStorage.setItem(storageKey, id);
    else localStorage.removeItem(storageKey);
    setSavedId(id);
  }
  function receive(next) {
    if (!alive.current) return;
    setOrder(next);
    if (next.status === "complete" && next.result) {
      remember(null);
      onResult(next.result, next.id, next);
    } else if (next.status !== "quoted") {
      remember(next.id);
    }
  }
  async function perform(status, action, needsWallet = true) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage(status);
    setError("");
    try {
      const session = needsWallet ? await studySession(wallet) : null;
      if (alive.current) await action(session);
    } catch (err) {
      if (alive.current) setError(err.message || "Could not complete the study request.");
    } finally {
      working.current = false;
      if (alive.current) { setBusy(false); setMessage(""); }
    }
  }
  async function follow(session, next) {
    receive(next);
    const until = Date.now() + STUDY_FUNCTION_MS + STUDY_RECEIPT_GRACE_MS;
    let paymentChecks = 0;
    while (alive.current && pending(next) && Date.now() < until) {
      if (next.message) break;
      if (next.status === "submitted" && ++paymentChecks > 24) break;
      const generating = next.status === "running";
      setMessage(next.status === "settling" ? "Settling token usage and returning the unused reserve to your wallet…" :
        generating ? "Generating your study material. You can reopen this receipt while it runs." : "Checking finalized payment and generating your material…");
      await wait(generating ? 10_000 : 2500);
      if (!alive.current) return;
      next = (await studyRequest(session, owner, "resume", { id: next.id })).order;
      receive(next);
    }
  }
  const resume = id => perform("Opening your request…", async session => {
    const data = await studyRequest(session, owner, "resume", { id });
    await follow(session, data.order);
  });
  const retry = notes => perform("Generating with your existing payment…", async session => {
    const data = await studyRequest(session, owner, "retry", { id: order.id, input: notes });
    await follow(session, data.order);
  });
  const quote = () => perform("Getting your estimate…", async session => {
    const data = await studyRequest(session, owner, "quote", { kind, input });
    receive(data.order);
  }, false);
  const pay = () => perform("Preparing your devnet payment…", async session => {
    const request = { id: order.id, kind, input, expected: order.quote };
    const prepared = await studyRequest(session, owner, "prepare", request);
    if (!alive.current) return;
    if (!prepared.blockhash) {
      await follow(session, prepared.order);
      if (prepared.order.status === "quoted") setError("The estimate changed. Review the updated total before paying.");
      return;
    }
    const confirmed = prepared.order.quote;
    if (confirmed.network !== STUDY_NETWORK || confirmed.mint !== order.quote.mint || confirmed.decimals !== order.quote.decimals ||
        confirmed.amountMicros !== order.quote.amountMicros || (order.treasury && prepared.order.treasury !== order.treasury)) throw Error("The quote changed. Get a new estimate.");
    setMessage("Approve the devnet payment in your wallet.");
    const signedPayment = await approveStudyPayment(wallet, prepared.order, prepared.blockhash);
    if (!alive.current) return;
    // Persist the order before submission so a lost response can be recovered without signing again.
    remember(order.id);
    setMessage("Submitting your signed payment…");
    let data;
    try { data = await studyRequest(session, owner, "submit", { ...request, signedPayment }); }
    catch (error) {
      if (error.code === "invalid_signed_payment") remember(null);
      throw error;
    }
    await follow(session, data.order);
  });
  const loadHistory = offset => perform("Loading your purchases…", async session => {
    const data = await studyRequest(session, owner, "history", { kind, offset });
    if (alive.current) { setHistory(previous => offset ? [...previous, ...data.orders] : data.orders); setHasMore(data.hasMore); }
  });
  const clear = () => { setOrder(null); remember(null); setError(""); };
  const symbol = order?.quote.symbol || "USDC";
  const devnet = order?.quote.network === STUDY_NETWORK;
  const metered = order?.quote.billing === "metered";
  const quoted = order?.status === "quoted";
  const displayedCost = order?.settlement?.chargedMicros ?? (quoted && metered ? order.quote.estimatedMicros : order?.quote.amountMicros);

  return (
    <section className="study-feature paid-study">
      <div className="study-feature-heading"><h2>{tool.title}</h2></div>
      <p className="muted">Generate with devnet {TOKEN_SYMBOL} test tokens. Reviewing cards and running a saved lab are free.</p>
      {!order && <>
        {savedId && <button className="btn" type="button" disabled={busy} onClick={() => resume(savedId)}>Resume previous request</button>}
        <label className="study-field-label" htmlFor={`ai-input-${kind}`}>{tool.label}</label>
        <textarea id={`ai-input-${kind}`} disabled={busy} value={input} onChange={e => setInput(e.target.value)} placeholder={tool.placeholder} />
        <button className="btn btn-primary" type="button" disabled={busy || !input.trim()} onClick={quote}>Get price estimate <Icon name="arrow" size={15} /></button>
      </>}
      {order && <div className="study-quote">
        <div className="sec-head"><strong>{quoted ? "Estimated cost" : order.settlement ? "Usage charge" : metered ? "Wallet reserve" : "Study purchase"}</strong></div>
        <p className="study-price">{formatMicros(displayedCost)} <small>{symbol}</small></p>
        {order.status === "quoted" && <>
          <dl><dt>Estimated input tokens</dt><dd>{order.quote.inputTokens.toLocaleString()}</dd>
            <dt>Estimated output tokens</dt><dd>{(order.quote.estimatedOutputTokens ?? order.quote.maxOutputTokens)?.toLocaleString()}</dd>
            {metered && <><dt>Refundable wallet reserve</dt><dd>{formatMicros(order.quote.amountMicros)} {symbol}</dd></>}</dl>
          {metered && <p className="muted">You pay for the tokens the model uses. Unused {symbol} returns to this wallet. Phantom also funds the temporary accounts in devnet SOL. Their rent is returned at settlement.</p>}
          <div className="study-purchase-actions"><button type="button" className="btn btn-primary" disabled={busy} onClick={pay}>{metered ? "Approve reserve and generate" : "Pay and generate"}</button>
            <button type="button" className="btn" disabled={busy} onClick={clear}>Change request</button></div>
        </>}
        {order.status !== "quoted" && <>
          <p className="muted">{order.title}</p>
          <p role="status">{order.message || (order.status === "settling" ? "Returning the unused reserve to your wallet." : order.status === "running" ? "Generation is in progress." : "Waiting for finalized payment.")}</p>
          {order.tokens && <p className="muted">{order.tokens.input.toLocaleString()} input tokens · {order.tokens.output.toLocaleString()} output tokens</p>}
          {order.settlement?.finalized && <p className="muted">{formatMicros(order.settlement.refundMicros)} {symbol} returned to your wallet.{" "}
            <a href={txUrl(order.settlement.signature)} target="_blank" rel="noreferrer">View settlement ↗</a></p>}
          {order.signature && <a className="sig" href={devnet ? txUrl(order.signature) : `https://explorer.solana.com/tx/${encodeURIComponent(order.signature)}`} target="_blank" rel="noreferrer">View {devnet ? "devnet" : "original"} payment ↗</a>}
          <p className="muted">Request ID <code>{order.id}</code></p>
          {typeof order.retryInput === "string" && <RetryGeneration key={order.id} order={order} tool={tool} busy={busy} onRetry={retry} />}
          <div className="study-purchase-actions"><button type="button" className="btn" disabled={busy} onClick={() => resume(order.id)}>Check request</button>
          {!pending(order) && <button type="button" className="text-btn" disabled={busy} onClick={clear}>Start another request</button>}</div>
        </>}
      </div>}
      {message && <p className="muted" role="status">{message}</p>}
      {error && <div role="alert"><p className="coral">{error}</p>{savedId && <button className="btn btn-sm" type="button" disabled={busy} onClick={() => resume(savedId)}>Check existing request</button>}</div>}
      <details className="study-history"><summary>Previous purchases</summary>
        <button className="btn btn-sm" type="button" disabled={busy} onClick={() => loadHistory(0)}>{history ? "Refresh purchases" : "Load purchases"}</button>
        {history?.length === 0 && <p className="muted">No purchases for this tool yet.</p>}
        {history?.map(item => <div className="study-history-row" key={item.id}><span><strong>{item.title}</strong><small>{item.status} · {formatMicros(item.settlement?.chargedMicros ?? item.quote.amountMicros)} {item.quote.symbol || "USDC"}{item.quote.billing === "metered" && !item.settlement ? " reserved" : ""} · {new Date(item.createdAt).toLocaleDateString()}</small></span>
          <button className="btn btn-sm" type="button" disabled={busy} onClick={() => resume(item.id)}>{item.status === "complete" ? "Open" : "Check"}</button></div>)}
        {hasMore && <button className="text-btn" type="button" disabled={busy} onClick={() => loadHistory(history.length)}>Load older purchases</button>}
      </details>
    </section>
  );
}
