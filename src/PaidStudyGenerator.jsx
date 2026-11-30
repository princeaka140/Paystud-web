import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import Icon from "./icons.jsx";
import { approveStudyPayment, studyRequest, studySession } from "./api.js";
import { formatMicros, STUDY_NETWORK } from "../shared/studyPayment.js";
import { TOKEN_SYMBOL, txUrl } from "./solana/config.js";

const tools = {
  flashcards: { title: "Generate a flashcard deck", label: "Your study notes", placeholder: "Paste the concepts and explanations you want to remember.", min: 20, max: 12000 },
  simulation: { title: "Build a simulation lab", label: "What would you like to model?", placeholder: "For example, model how the temperature of a cup of tea changes with room temperature and cooling rate.", min: 8, max: 3000 },
};
const pending = order => order && ["submitted","running"].includes(order.status);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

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
      onResult(next.result, next.id);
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
    for (let attempt = 0; alive.current && pending(next) && attempt < 24; attempt++) {
      if (next.message) break;
      setMessage(next.status === "running" ? "Generating your study material…" : "Checking finalized payment and generating your material…");
      await wait(2500);
      if (!alive.current) return;
      next = (await studyRequest(session, owner, "resume", { id: next.id })).order;
      receive(next);
    }
  }
  const resume = id => perform("Opening your request…", async session => {
    const data = await studyRequest(session, owner, "resume", { id });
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
    const data = await studyRequest(session, owner, "submit", { ...request, signedPayment });
    await follow(session, data.order);
  });
  const loadHistory = offset => perform("Loading your purchases…", async session => {
    const data = await studyRequest(session, owner, "history", { kind, offset });
    if (alive.current) { setHistory(previous => offset ? [...previous, ...data.orders] : data.orders); setHasMore(data.hasMore); }
  });
  const clear = () => { setOrder(null); remember(null); setError(""); };
  const bytes = new TextEncoder().encode(input.trim()).length;
  const symbol = order?.quote.symbol || "USDC";
  const devnet = order?.quote.network === STUDY_NETWORK;

  return (
    <section className="study-feature paid-study">
      <div className="study-feature-heading"><h2>{tool.title}</h2></div>
      <p className="muted">Generate with devnet {TOKEN_SYMBOL} test tokens. Reviewing cards and running a saved lab are free.</p>
      {!order && <>
        {savedId && <button className="btn" type="button" disabled={busy} onClick={() => resume(savedId)}>Resume previous request</button>}
        <label className="study-field-label" htmlFor={`ai-input-${kind}`}>{tool.label}</label>
        <textarea id={`ai-input-${kind}`} disabled={busy} value={input} maxLength={tool.max} onChange={e => setInput(e.target.value)} placeholder={tool.placeholder} />
        {bytes > tool.max && <p className="coral">Shorten the input to {tool.max.toLocaleString()} UTF-8 bytes.</p>}
        <button className="btn btn-primary" type="button" disabled={busy || bytes < tool.min || bytes > tool.max} onClick={quote}>Get price estimate <Icon name="arrow" size={15} /></button>
      </>}
      {order && <div className="study-quote">
        <div className="sec-head"><strong>{order.status === "quoted" ? "Estimated cost" : "Study purchase"}</strong></div>
        <p className="study-price">{formatMicros(order.quote.amountMicros)} <small>{symbol}</small></p>
        {order.status === "quoted" && <>
          <dl><dt>Input token allowance</dt><dd>{order.quote.inputTokens.toLocaleString()}</dd>
            <dt>Output token allowance</dt><dd>{order.quote.maxOutputTokens.toLocaleString()}</dd></dl>
          <div className="study-purchase-actions"><button type="button" className="btn btn-primary" disabled={busy} onClick={pay}>Pay and generate</button>
            <button type="button" className="btn" disabled={busy} onClick={clear}>Change request</button></div>
        </>}
        {order.status !== "quoted" && <>
          <p className="muted">{order.title}</p>
          <p role="status">{order.message || (order.status === "running" ? "Generation is in progress." : "Waiting for finalized payment.")}</p>
          {order.signature && <a className="sig" href={devnet ? txUrl(order.signature) : `https://explorer.solana.com/tx/${encodeURIComponent(order.signature)}`} target="_blank" rel="noreferrer">View {devnet ? "devnet" : "original"} payment ↗</a>}
          <p className="muted">Request ID <code>{order.id}</code></p>
          <div className="study-purchase-actions"><button type="button" className="btn" disabled={busy} onClick={() => resume(order.id)}>Check request</button>
          {!pending(order) && <button type="button" className="text-btn" disabled={busy} onClick={clear}>Start another request</button>}</div>
        </>}
      </div>}
      {message && <p className="muted" role="status">{message}</p>}
      {error && <div role="alert"><p className="coral">{error}</p>{savedId && <button className="btn btn-sm" type="button" disabled={busy} onClick={() => resume(savedId)}>Check existing request</button>}</div>}
      <details className="study-history"><summary>Previous purchases</summary>
        <button className="btn btn-sm" type="button" disabled={busy} onClick={() => loadHistory(0)}>{history ? "Refresh purchases" : "Load purchases"}</button>
        {history?.length === 0 && <p className="muted">No purchases for this tool yet.</p>}
        {history?.map(item => <div className="study-history-row" key={item.id}><span><strong>{item.title}</strong><small>{item.status} · {formatMicros(item.quote.amountMicros)} {item.quote.symbol || "USDC"} · {new Date(item.createdAt).toLocaleDateString()}</small></span>
          <button className="btn btn-sm" type="button" disabled={busy} onClick={() => resume(item.id)}>{item.status === "complete" ? "Open" : "Check"}</button></div>)}
        {hasMore && <button className="text-btn" type="button" disabled={busy} onClick={() => loadHistory(history.length)}>Load older purchases</button>}
      </details>
    </section>
  );
}
