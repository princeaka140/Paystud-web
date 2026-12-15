import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useChain } from "../ChainContext.jsx";
import { PROGRAM_ID, PAYMENT_MINT, TOKEN_SYMBOL, addrUrl, fromUnits, short } from "../solana/config.js";
import Icon from "../icons.jsx";
import Brand from "../Brand.jsx";
import LearningArt from "../LearningArt.jsx";

const STEPS = [
  { icon: "cap", tone: "blue", title: "Find your peer tutor", text: "Browse sessions that students have posted. Pick a topic, a price, and a time that works for you." },
  { icon: "lock", tone: "amber", title: "Book with escrow", text: "Reserve your session with your wallet. The program holds your payment while you meet with your tutor." },
  { icon: "star", tone: "green", title: "Confirm and review", text: "Once your tutor marks the session delivered, confirm to release payment and leave a rating." },
];
const PROTECTIONS = [
  ["Can I cancel my booking?", "Cancel before the session starts to receive a full refund."],
  ["What if my tutor misses the session?", "You can reclaim your funds 24 hours after the scheduled start time if the tutor hasn’t marked the session delivered."],
  ["What if a student forgets to confirm?", "Tutors can claim payment 72 hours after marking a session delivered."],
];
const INSTRUCTIONS = [
  ["create_offer", "The tutor posts a topic, price, and start time. The program creates the session’s escrow vault."],
  ["book_session", "The student reserves the session and transfers the price to the vault."],
  ["mark_delivered", "After the start time, the tutor marks the session delivered and the review window opens."],
  ["confirm_complete", "The student releases payment to the tutor. The program closes the vault and returns its rent."],
  ["leave_rating", "The student can leave a rating from one to five on the tutor’s profile."],
];
const BENEFITS = [
  ["shield", "Program-held escrow", "A Solana program holds session funds and releases them according to the booking rules."],
  ["bolt", "Fast settlement", "Payments settle in seconds with a small network fee, even for a single study session."],
  ["star", "Portable reputation", "Completed sessions and student ratings stay with each tutor’s wallet."],
  ["token", "SPL tokens", "Each offer specifies its payment token. PayStud uses devnet " + TOKEN_SYMBOL + " by default."],
  ["search", "Public receipts", "Inspect the accounts, instructions, and balance changes behind any session payment."],
  ["wallet", "Wallet sign-in", "Use the same wallet to learn, teach, and manage your sessions."],
];
const FAQ = [
  ["Do I need crypto experience?", "You can start with Phantom or Solflare. Tutoring sessions, AI decks and labs use test tokens on Solana devnet. You see a price before approving each purchase in your wallet."],
  ["Can a tutor help with my assignments?", "Tutors can explain a concept, walk through a problem, or help you practice. You’re responsible for completing your own graded work."],
  ["Which tokens can I use?", "The program supports standard SPL tokens, and the default payment token is " + TOKEN_SYMBOL + ". Token-2022 support is planned."],
  ["Has the program been audited?", "PayStud is an open-source devnet demo and has yet to undergo a security audit. An audit is planned before a mainnet launch."],
];

function LiveActivity({ onSeeMore, onOpenTransaction }) {
  const { connection } = useConnection();
  const { offers, profiles, loading, error, refresh } = useChain();
  const [copyLabel, setCopyLabel] = useState("Copy");
  const [transactions, setTransactions] = useState([]);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [feedError, setFeedError] = useState(false);
  const address = PROGRAM_ID.toBase58();
  const locked = offers.filter((offer) => offer.mint.equals(PAYMENT_MINT) && ["booked", "delivered"].includes(offer.status))
    .reduce((sum, offer) => sum + fromUnits(offer.price), 0);
  const stats = [
    [Object.keys(profiles).length, "Tutors"],
    [offers.length, "Sessions posted"],
    [offers.filter((offer) => offer.status === "completed").length, "Sessions completed"],
    [`${locked} ${TOKEN_SYMBOL}`, "Held in escrow"],
  ];

  useEffect(() => {
    let active = true;
    let pending = false;
    let subscriptionId;
    let debounceId;
    let lastLoad = 0;
    async function load() {
      if (pending || Date.now() - lastLoad < 14_000) return;
      pending = true;
      lastLoad = Date.now();
      try {
        const latest = await connection.getSignaturesForAddress(PROGRAM_ID, { limit: 5 }, "confirmed");
        if (active) {
          setTransactions(latest);
          setFeedError(false);
        }
      } catch {
        if (active) setFeedError(true);
      } finally {
        pending = false;
        if (active) setLoadingFeed(false);
      }
    }
    load();
    const timer = window.setInterval(load, 15_000);
    try {
      subscriptionId = connection.onLogs(PROGRAM_ID, () => {
        window.clearTimeout(debounceId);
        debounceId = window.setTimeout(load, 500);
      }, "confirmed");
    } catch (err) {
      console.error("Could not subscribe to PayStud transaction logs.", err);
    }
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearTimeout(debounceId);
      if (subscriptionId !== undefined) connection.removeOnLogsListener(subscriptionId).catch(console.error);
    };
  }, [connection]);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopyLabel("Copied");
    } catch {
      setCopyLabel("Select the address to copy");
    }
  }

  return (
    <section className="landing-block network-block" id="onchain" aria-labelledby="network-title">
      <div className="block-heading">
        <h2 id="network-title">Network activity</h2>
        <button className="inline-action" type="button" onClick={onSeeMore}>Open explorer <Icon name="arrowUpRight" size={16} /></button>
      </div>
      <div className="network-stats">
        {stats.map(([value, label]) => <div key={label}><strong className="num">{loading ? "…" : error ? "—" : value}</strong><span>{label}</span></div>)}
      </div>
      {error && <div className="network-error" role="status"><span>Devnet statistics are temporarily unavailable.</span><button className="text-btn" type="button" onClick={() => refresh()}>Retry</button></div>}
      <div className="network-feed">
        <div className="feed-heading"><h3>Recent transactions</h3><span>Updates every 15 seconds</span></div>
        {loadingFeed && <p className="muted" role="status">Loading transactions from Solana devnet…</p>}
        {feedError && <p className="muted" role="status">The transaction feed couldn’t refresh. Retrying automatically.</p>}
        {!loadingFeed && !feedError && transactions.length === 0 && <p className="muted">No program transactions have been recorded yet.</p>}
        {transactions.map((tx) => (
          <button key={tx.signature} className="feed-row" type="button" onClick={() => onOpenTransaction(tx.signature)}>
            <span className={`badge badge-${tx.err ? "red" : "green"}`}>{tx.err ? "Failed" : "Confirmed"}</span>
            <strong>{short(tx.signature)}</strong>
            <span>{tx.blockTime ? new Date(tx.blockTime * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : `Slot ${tx.slot}`}</span>
            <Icon name="arrowUpRight" size={15} />
          </button>
        ))}
      </div>
      <div className="program-address">
        <span>Devnet program</span><code>{address}</code>
        <button type="button" className="inline-action" onClick={copyAddress} onBlur={() => setCopyLabel("Copy")} aria-live="polite"><Icon name="copy" size={14} />{copyLabel}</button>
        <a className="inline-action" href={addrUrl(address)} target="_blank" rel="noreferrer">PayStud Explorer <Icon name="arrowUpRight" size={14} /></a>
      </div>
    </section>
  );
}

function Questions({ items }) {
  return (
    <div className="question-list">
      {items.map(([question, answer]) => (
        <details key={question}>
          <summary>{question}<Icon name="plus" size={17} /></summary>
          <p>{answer}</p>
        </details>
      ))}
    </div>
  );
}

export default function Preview({ onGetStarted, onSeeMore, onOpenTransaction }) {
  return (
    <div className="landing">
      <section className="landing-intro" aria-labelledby="intro-title">
        <div className="intro-copy">
          <p className="network-tag"><i aria-hidden="true" />Live on Solana devnet</p>
          <h1 id="intro-title">Learn together.<br /><em>Pay securely.</em></h1>
          <p className="intro-description">Book a session with a fellow student. Your payment stays in escrow until you confirm the session is complete.</p>
          <div className="intro-actions">
            <button className="brand-action" type="button" onClick={onGetStarted}>Get started <Icon name="arrow" size={17} /></button>
            <a className="secondary-action" href="#how-it-works"><span className="play-symbol" aria-hidden="true" />How it works</a>
          </div>
        </div>
        <div className="study-print">
          <div className="print-grid" aria-hidden="true" />
          <span className="print-crop crop-top" aria-hidden="true" />
          <span className="print-crop crop-bottom" aria-hidden="true" />
          <LearningArt />
          <a href="#protection" className="escrow-caption">
            <span className="caption-icon"><Icon name="shield" size={20} /></span>
            <span><small>Session payments</small><strong>Secured by escrow</strong></span>
            <Icon name="arrowUpRight" size={14} />
          </a>
        </div>
      </section>

      <section className="partner-strip" aria-label="Community partners">
        <p>Community <br />partners</p>
        <ul>
          <li className="solana-partner"><span className="solana-symbol" aria-hidden="true"><i /><i /><i /></span>Solana</li>
          <li className="academic-partner"><Icon name="book" size={29} /><span>The Impactful<br />Academic Community</span></li>
          <li className="nutrifam-partner"><Icon name="leaf" size={28} />NutrifamA2Z</li>
        </ul>
      </section>

      <section className="landing-block" id="how-it-works">
        <div className="block-heading"><h2>How PayStud works</h2><a className="inline-action" href="#onchain">View on-chain activity <Icon name="arrow" size={15} /></a></div>
        <ol className="session-steps">
          {STEPS.map(({ icon, tone, title, text }) => (
            <li key={title} className={`step-card step-${tone}`}><span className="step-icon"><Icon name={icon} size={24} /></span><h3>{title}</h3><p>{text}</p></li>
          ))}
        </ol>
        <details className="instruction-guide">
          <summary><Icon name="layers" size={16} />View on-chain instructions<Icon name="chevron" size={14} /></summary>
          <dl>{INSTRUCTIONS.map(([name, description]) => <div key={name}><dt><code>{name}</code></dt><dd>{description}</dd></div>)}</dl>
        </details>
      </section>

      <section className="protection-block" id="protection">
        <div className="receipt">
          <div className="receipt-head"><span className="receipt-icon"><Icon name="lock" size={20} /></span><span>Example receipt</span></div>
          <h3>Session booking</h3>
          <dl><dt>From</dt><dd>Student wallet</dd><dt>To</dt><dd>Escrow vault</dd><dt>Amount</dt><dd>5 {TOKEN_SYMBOL}</dd><dt>Network fee</dt><dd>~0.000005 SOL</dd></dl>
          <div className="receipt-foot"><span className="status-dot" />Devnet <code>book_session</code></div>
        </div>
        <div className="protection-copy"><h2>How your payment is protected</h2><p>Escrow gives both sides a clear way to handle a missed session, a cancellation, or a delayed confirmation.</p><Questions items={PROTECTIONS} /></div>
      </section>

      <section className="landing-block benefit-block" id="why">
        <div className="block-heading"><h2>Why Solana?</h2></div>
        <div className="benefit-grid">{BENEFITS.map(([icon, title, text]) => (
          <article key={title}><Icon name={icon} size={22} /><div><h3>{title}</h3><p>{text}</p></div></article>
        ))}</div>
      </section>
      <LiveActivity onSeeMore={onSeeMore} onOpenTransaction={onOpenTransaction} />
      <section className="landing-block faq-block" id="faq"><h2>Frequently asked questions</h2><Questions items={FAQ} /></section>
      <footer className="site-footer">
        <Brand />
        <nav aria-label="Footer"><a href="#how-it-works">How it works</a><a href="#faq">FAQ</a><button className="inline-action" type="button" onClick={onSeeMore}>Explorer <Icon name="arrowUpRight" size={14} /></button></nav>
        <button className="brand-action" type="button" onClick={onGetStarted}>Connect wallet <Icon name="arrow" size={15} /></button>
      </footer>
    </div>
  );
}
