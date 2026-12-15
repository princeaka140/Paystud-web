import { useEffect, useState } from "react";
import { useChain } from "../ChainContext.jsx";
import { PAYMENT_MINT, TOKEN_SYMBOL, short } from "../solana/config.js";
import Icon from "../icons.jsx";
import LearningArt from "../LearningArt.jsx";
import { readStudyStreak, subscribeToStudyProgress } from "../studyProgress.js";

const when = (ts) => new Date(ts * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

const TOOLS = [
  { tab: "learn", icon: "users", tone: "blue", title: "Get help from a tutor", text: "Find peer support for a topic or course." },
  { tab: "study", mode: "flashcards", icon: "cards", tone: "violet", title: "Practice with flashcards", text: "Turn your notes into focused study cards." },
  { tab: "study", mode: "questions", icon: "help", tone: "green", title: "Ask a question", text: "Get help from students working on the same topic." },
  { tab: "study", mode: "partners", icon: "partner", tone: "amber", title: "Find a study partner", text: "Pair up for accountability on the same subject." },
  { tab: "groups", icon: "users", tone: "blue", title: "Join a study community", text: "Chat, share updates, and study together." },
  { tab: "study", mode: "labs", icon: "flask", tone: "violet", title: "Run a simulation lab", text: "Explore physics, chemistry, and biology." },
  { tab: "books", icon: "book", tone: "green", title: "Pass a book on", text: "Pass on used books or find one for your course." },
  { tab: "bounties", icon: "cap", tone: "amber", title: "Unlock academic bounties", text: "Find rewards for your teaching and academic achievements." },
];

export default function Home({ setTab }) {
  const chain = useChain();
  const { offers, profiles, publicKey } = chain;
  const recentActivity = chain.hist.slice(0, 4);
  const ownerKey = publicKey?.toBase58() || "";
  const [studyStreak, setStudyStreak] = useState(() => readStudyStreak(ownerKey));

  useEffect(() => {
    const updateStreak = () => setStudyStreak(readStudyStreak(ownerKey));
    updateStreak();
    const unsubscribe = subscribeToStudyProgress(updateStreak);
    const timerId = window.setInterval(updateStreak, 60_000);
    return () => {
      unsubscribe();
      window.clearInterval(timerId);
    };
  }, [ownerKey]);

  const mySessions = publicKey
    ? offers.filter((o) => o.student.equals(publicKey) && o.mint.equals(PAYMENT_MINT) && (o.status === "booked" || o.status === "delivered"))
    : [];
  const nextSession = [...mySessions].sort((a, b) => a.scheduledAt - b.scheduledAt)[0];
  const nextTutor = nextSession ? profiles[nextSession.tutor.toBase58()]?.name || short(nextSession.tutor) : "";

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{chain.myProfile?.name ? `Welcome back, ${chain.myProfile.name}` : "Your learning overview"}</h1>
          <p className="muted">Your sessions, study progress, and wallet activity.</p>
        </div>
      </header>

      <section className="stat-grid" aria-label="Summary">
        <article className="surface stat">
          <span className="stat-icon tone-blue"><Icon name="wallet" /></span>
          <span className="stat-label">Available balance</span>
          <strong className="stat-value num">{chain.tokenBal}<small>{TOKEN_SYMBOL}</small></strong>
          <span className="stat-foot">Devnet test balance</span>
        </article>
        <article className="surface stat">
          <span className="stat-icon tone-green"><Icon name="lock" /></span>
          <span className="stat-label">In escrow</span>
          <strong className="stat-value num">{chain.escrow}<small>{TOKEN_SYMBOL}</small></strong>
          <span className="stat-foot">Released when you confirm</span>
        </article>
        <article className="surface stat">
          <span className="stat-icon tone-violet"><Icon name="calendar" /></span>
          <span className="stat-label">Active sessions</span>
          <strong className="stat-value num">{mySessions.length}</strong>
          <span className="stat-foot">Booked or awaiting confirmation</span>
        </article>
        <article className="surface stat">
          <span className="stat-icon tone-amber"><Icon name="flame" /></span>
          <span className="stat-label">Study streak on this device</span>
          <strong className="stat-value num">{studyStreak}<small>days</small></strong>
          <span className="stat-foot">
            {studyStreak === 0
              ? "Complete a study activity to start"
              : "Consecutive days with study activity"}
          </span>
        </article>
      </section>

      <div className="dash-grid">
        <div className="dash-main">
          <section className="hero-banner">
            <div className="hero-copy">
              <h2>Learn with a peer tutor.</h2>
              <p>Find a student who knows your topic and book a time to work through it together.</p>
              <button className="btn btn-primary" onClick={() => setTab("learn")}>Browse sessions <Icon name="arrow" size={16} /></button>
            </div>
            <div className="dashboard-illustration" aria-hidden="true"><LearningArt /></div>
          </section>

          <section aria-labelledby="tools-title">
            <div className="sec-head">
              <h2 id="tools-title">Learning tools</h2>
            </div>
            <div className="tile-grid">
              {TOOLS.map((tool) => (
                <button className="tile" key={tool.title} onClick={() => setTab(tool.tab, tool.mode)}>
                  <span className={`tile-icon tone-${tool.tone}`}><Icon name={tool.icon} size={20} /></span>
                  <span className="tile-copy">
                    <strong>{tool.title}</strong>
                    <small>{tool.text}</small>
                  </span>
                  <Icon name="arrow" size={16} className="tile-arrow" />
                </button>
              ))}
            </div>
          </section>
        </div>

        <aside className="dash-side">
          <section className="surface">
            <div className="surface-head">
              <h2>Next session</h2>
              <button className="text-btn" onClick={() => setTab("learn")}>{nextSession ? "Manage" : "Browse tutors"}</button>
            </div>
            {nextSession ? (
              <div className="next-session">
                <span className="stat-icon tone-violet"><Icon name="calendar" /></span>
                <div>
                  <strong>{nextSession.topic}</strong>
                  <p className="muted">with {nextTutor}</p>
                  <p className="muted">{when(nextSession.scheduledAt)}</p>
                </div>
              </div>
            ) : (
              <div className="empty-state">
                <span className="empty-icon"><Icon name="calendar" size={20} /></span>
                <strong>No sessions booked</strong>
                <p>Book a tutor and your next session will appear here.</p>
              </div>
            )}
          </section>

          <section className="surface">
            <div className="surface-head">
              <h2>Recent activity</h2>
              <button className="text-btn" onClick={() => setTab("wallet")}>View all</button>
            </div>
            {recentActivity.length === 0 ? (
              <div className="empty-state">
                <span className="empty-icon"><Icon name="inbox" size={20} /></span>
                <strong>No activity yet</strong>
                <p>Your wallet updates will appear here.</p>
              </div>
            ) : (
              <ul className="activity-feed">
                {recentActivity.map((item, index) => (
                  <li key={`${item.t}-${index}`}>
                    <span className="activity-dot" aria-hidden="true" />
                    <span className="activity-label">{item.t}</span>
                    {item.a && <strong className="num">{item.a}</strong>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <aside className="trust-note">
            <Icon name="shield" size={18} />
            <p><strong>Payments stay protected.</strong> Session funds are held in escrow until you confirm the work is complete.</p>
          </aside>
        </aside>
      </div>
    </div>
  );
}
