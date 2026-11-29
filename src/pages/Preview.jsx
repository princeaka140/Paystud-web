import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useChain } from "../ChainContext.jsx";
import { PROGRAM_ID, PAYMENT_MINT, TOKEN_SYMBOL, addrUrl, fromUnits, short } from "../solana/config.js";

const STEPS = [
  ["01", "Tutor posts a session", "Topic, price and start time go on-chain. An empty escrow vault is created for it.", "create_offer"],
  ["02", "Student books", "The price moves from the student’s wallet into the vault. Nobody can spend it from there.", "book_session"],
  ["03", "Session happens", "After the start time the tutor marks it delivered. The student’s review window opens.", "mark_delivered"],
  ["04", "Student confirms", "One tap releases the vault to the tutor. The vault is closed and its rent returned.", "confirm_complete"],
  ["05", "Rating is recorded", "A 1 to 5 rating is stored under the tutor’s profile, so reputation travels with their wallet.", "leave_rating"],
];
const SAFE = [
  ["Cancel before it starts", "The student gets a full refund.", "refund"],
  ["Tutor doesn’t show", "24 hours after the start time, the student reclaims the funds.", "refund"],
  ["Student goes silent", "72 hours after delivery, the tutor can claim payment.", "claim_after_timeout"],
];
const WHY = [
  ["Escrow held by code", "Funds sit in a program-controlled vault. No company holds your money, and only the program’s rules can move it."],
  ["Seconds and cents", "Payouts settle in seconds and cost a fraction of a cent, so small tutoring payments make sense."],
  ["Reputation you own", "Ratings and completed sessions live on-chain under a tutor’s wallet. They can’t be faked or deleted."],
  ["Any SPL token", "Each session picks its payment token: USDC, USDT or another SPL token."],
  ["Open and verifiable", "The program is public on Solana Explorer, and every payment links to a real transaction."],
  ["No passwords", "Your wallet is your account. Connect, book or teach, and disconnect when you’re done."],
];
const FAQ = [
  ["Do I need crypto experience?", "No. Install Phantom or Solflare, switch to Devnet, and get free test tokens. PayStud is running on devnet, so no real money is involved."],
  ["What if my tutor doesn’t show up?", "Cancel before the start time for a full refund, or reclaim your funds 24 hours after the start time. The program enforces both."],
  ["Is this for doing my assignments?", "No. PayStud is for teaching and guidance: explaining a hard concept or walking through a problem. Finished graded work isn’t what it’s for."],
  ["Which tokens can I use?", "Any standard SPL token. The default is USDC. Tokens on the newer Token-2022 standard are on the roadmap."],
  ["Is it audited?", "Not yet. This is a devnet demo of an open-source program. An audit comes before any mainnet launch."],
];
const PARTNERS = ["Solana", "The Impactful Academic Community", "NutrifamA2Z"];

function Hero3D() {
  return (
    <svg className="bc-art" viewBox="0 0 460 340" role="img" aria-label="Student payment flows into an escrow vault, then to the tutor">
      <g className="bc-chain">
        {[0, 1, 2, 3, 4].map((i) => <rect key={i} x={20 + i * 88} y="296" width="56" height="26" rx="6" />)}
        {[0, 1, 2, 3].map((i) => <line key={i} x1={76 + i * 88} y1="309" x2={108 + i * 88} y2="309" />)}
      </g>
      <path className="bc-wire" d="M92 150 H170" /><path className="bc-wire" d="M290 150 H368" />
      <path className="bc-flow" d="M92 150 H170" /><path className="bc-flow" d="M290 150 H368" />
      <g className="bc-node"><circle cx="62" cy="150" r="34" /><text x="62" y="146" textAnchor="middle">Student</text><text className="bc-sub" x="62" y="162" textAnchor="middle">wallet</text></g>
      <g className="bc-vault">
        <polygon points="230,78 290,114 290,186 230,222 170,186 170,114" />
        <rect x="205" y="132" width="50" height="40" rx="7" /><path d="M215 132 v-10 a15 15 0 0 1 30 0 v10" />
        <text x="230" y="258" textAnchor="middle">Escrow vault (PDA)</text>
      </g>
      <g className="bc-node"><circle cx="398" cy="150" r="34" /><text x="398" y="146" textAnchor="middle">Tutor</text><text className="bc-sub" x="398" y="162" textAnchor="middle">wallet</text></g>
      <text className="bc-sub" x="131" y="138" textAnchor="middle">book</text>
      <text className="bc-sub" x="329" y="138" textAnchor="middle">confirm</text>
    </svg>
  );
}

export default function Preview({ onGetStarted, onSeeMore, onOpenTransaction }) {
  const { connection } = useConnection();
  const { offers, profiles, loading, error: chainError, refresh } = useChain();
  const [copied, setCopied] = useState(false);
  const [transactions, setTransactions] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingTransactions, setLoadingTransactions] = useState(true);
  const [transactionError, setTransactionError] = useState("");
  const mine = offers.filter((o) => o.mint.equals(PAYMENT_MINT));
  const locked = mine.filter((o) => o.status === "booked" || o.status === "delivered").reduce((s, o) => s + fromUnits(o.price), 0);
  const stats = [
    [Object.keys(profiles).length, "Tutors"],
    [offers.length, "Sessions posted"],
    [offers.filter((o) => o.status === "completed").length, "Completed"],
    [`${locked} ${TOKEN_SYMBOL}`, "Locked in escrow now"],
  ];
  const copy = () => { navigator.clipboard?.writeText(PROGRAM_ID.toBase58()); setCopied(true); setTimeout(() => setCopied(false), 1500); };

  useEffect(() => {
    let active = true;
    let requestInFlight = false;
    let subscriptionId;
    let debounceId;
    let lastLoadAt = 0;
    const pageSize = 20;
    const loadLatest = async (background = false) => {
      if (requestInFlight || (background && Date.now() - lastLoadAt < 15_000)) return;
      requestInFlight = true;
      lastLoadAt = Date.now();
      try {
        const latest = await connection.getSignaturesForAddress(PROGRAM_ID, { limit: pageSize }, "confirmed");
        if (!active) return;
        setTransactions((current) => {
          const known = new Set(current.map((item) => item.signature));
          return [...latest.filter((item) => !known.has(item.signature)), ...current]
            .sort((a, b) => (b.blockTime || 0) - (a.blockTime || 0));
        });
        setHasMore(latest.length === pageSize);
        setTransactionError("");
      } catch (error) {
        if (active) setTransactionError(`Couldn't load live transactions. ${error?.message || "Check your connection and try again."}`);
      } finally {
        requestInFlight = false;
        if (active) setLoadingTransactions(false);
      }
    };

    loadLatest();
    const timer = window.setInterval(() => loadLatest(true), 15_000);
    try {
      subscriptionId = connection.onLogs(PROGRAM_ID, () => {
        window.clearTimeout(debounceId);
        debounceId = window.setTimeout(() => loadLatest(true), 500);
      }, "confirmed");
    } catch (error) {
      console.error("Could not subscribe to PayStud transaction logs; polling continues.", error);
    }
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(debounceId);
      if (subscriptionId !== undefined) {
        connection.removeOnLogsListener(subscriptionId).catch((error) => {
          console.error("Could not remove PayStud transaction log subscription.", error);
        });
      }
    };
  }, [connection]);

  return (
    <div className="public-preview bc">
      <section className="bc-hero">
        <div>
          <p className="bc-pill"><i /> Live on Solana devnet</p>
          <h1>Learn from students. <span>Pay through escrow, not trust.</span></h1>
          <p className="landing-lede">PayStud is a peer tutoring marketplace on Solana. Your payment is locked in an on-chain vault and released only when the session is done, so tutors get paid and students are protected.</p>
          <div className="landing-actions">
            <button className="public-join" onClick={onGetStarted}>Connect wallet <span aria-hidden="true">→</span></button>
            <a className="bc-link" href="#how-it-works">See how it works</a>
          </div>
          <ul className="bc-chips"><li>Open source</li><li>No passwords</li><li>Any SPL token</li><li>Rules enforced by code</li></ul>
        </div>
        <Hero3D />
      </section>

      <section className="bc-partners" aria-label="Our partners">
        <p className="eyebrow">PARTNERS WITH</p>
        <div className="bc-partners-window">
          <div className="bc-partners-track">
            {[0, 1].map((copy) => (
              <ul className="bc-partners-list" key={copy} aria-hidden={copy === 1 ? "true" : undefined}>
                {PARTNERS.map((partner) => <li key={partner}>{partner}</li>)}
              </ul>
            ))}
          </div>
        </div>
      </section>

      <section className="bc-live" id="onchain" aria-label="Live on-chain data">
        <div className="bc-stats">
          {stats.map(([v, l]) => <div key={l}><strong className="num">{loading ? "…" : v}</strong><small>{l}</small></div>)}
        </div>
        {chainError && (
          <div className="bc-chain-error">
            <p className="coral" role="alert">{chainError}</p>
            <button type="button" className="bc-load-more" onClick={() => refresh()}>Retry live data</button>
          </div>
        )}
        <div className="bc-prog">
          <span className="eyebrow">PROGRAM ID · DEVNET</span>
          <code>{PROGRAM_ID.toBase58()}</code>
          <div><button type="button" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
            <a href={addrUrl(PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">View on Solana Explorer ↗</a></div>
        </div>
        <div className="bc-feed">
          <div className="bc-feed-heading">
            <div><p className="eyebrow">LIVE ON-CHAIN</p><h2>Program transactions</h2></div>
            <span className="bc-live-indicator"><i /> Live · refreshes every 15 seconds</span>
          </div>
          {transactionError && <p className="coral" role="alert">{transactionError}</p>}
          {loadingTransactions && <p className="muted" role="status">Loading transactions from Solana devnet…</p>}
          {!loadingTransactions && !transactionError && transactions.length === 0 && (
            <p className="muted">No program transactions have been recorded yet.</p>
          )}
          {transactions.length > 0 && (
            <div className="bc-transaction-list">
              {transactions.map((transaction) => (
                <button className="bc-transaction bc-transaction-button" key={transaction.signature} type="button" onClick={() => onOpenTransaction(transaction.signature)}>
                  <span className={`bc-transaction-status${transaction.err ? " is-failed" : ""}`}>
                    {transaction.err ? "Failed" : "Confirmed"}
                  </span>
                  <span className="bc-transaction-signature">{short(transaction.signature)} →</span>
                  <span className="muted">{transaction.blockTime
                    ? new Date(transaction.blockTime * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
                    : `Slot ${transaction.slot}`}</span>
                </button>
              ))}
            </div>
          )}
          {hasMore && (
            <button className="bc-load-more" type="button" onClick={onSeeMore}>
              See more
            </button>
          )}
        </div>
      </section>

      <section className="landing-section" id="how-it-works">
        <div className="landing-section-heading"><div><p className="eyebrow">HOW THE ESCROW WORKS</p><h2>Five steps, every one on-chain</h2></div>
          <p>Each step is a transaction anyone can verify on Solana Explorer.</p></div>
        <ol className="bc-steps">
          {STEPS.map(([n, t, d, ix]) => <li key={n}><span>{n}</span><h3>{t}</h3><p>{d}</p><code>{ix}</code></li>)}
        </ol>
        <div className="bc-safe">
          <h3>When things don’t go to plan</h3>
          <div>{SAFE.map(([t, d, ix]) => <article key={t}><strong>{t}</strong><p>{d}</p><code>{ix}</code></article>)}</div>
        </div>
      </section>

      <section className="landing-section" id="why">
        <div className="landing-section-heading"><div><p className="eyebrow">WHY BLOCKCHAIN</p><h2>Built on Solana for a reason</h2></div>
          <p>Not blockchain for show. Each feature fixes a real problem with paying a stranger online.</p></div>
        <div className="bc-grid">{WHY.map(([t, d], i) => <article key={t}><span>{String(i + 1).padStart(2, "0")}</span><h3>{t}</h3><p>{d}</p></article>)}</div>
      </section>

      <section className="bc-receipt-wrap">
        <div><p className="eyebrow">UNDER THE HOOD</p><h2>Every payment leaves a receipt</h2>
          <p className="muted">Booking a session is a single Solana transaction. Anyone can open it and see exactly where the money went. Example:</p></div>
        <div className="bc-receipt" aria-label="Example transaction">
          <div><b>book_session</b><em>✓ Finalized</em></div>
          <dl>
            <dt>From</dt><dd>Student wallet</dd>
            <dt>To</dt><dd>Escrow vault (PDA)</dd>
            <dt>Amount</dt><dd>5 {TOKEN_SYMBOL}</dd>
            <dt>Program</dt><dd>{PROGRAM_ID.toBase58().slice(0, 6)}…{PROGRAM_ID.toBase58().slice(-4)}</dd>
            <dt>Network fee</dt><dd>~0.000005 SOL</dd>
          </dl>
        </div>
      </section>

      <section className="landing-section" id="faq">
        <div className="landing-section-heading"><div><p className="eyebrow">QUESTIONS</p><h2>Good to know</h2></div></div>
        <div className="bc-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </section>

      <footer className="landing-footer">
        <div><p className="eyebrow">READY WHEN YOU ARE</p><h2>Teach what you know. Learn what you don’t.</h2>
        </div>
        <button className="public-join" onClick={onGetStarted}>Connect wallet <span aria-hidden="true">→</span></button>
      </footer>
    </div>
  );
}
