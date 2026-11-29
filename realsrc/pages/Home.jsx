import { useChain } from "../ChainContext.jsx";
import { TOKEN_SYMBOL, short } from "../solana/config.js";

export default function Home({ setTab }) {
  const chain = useChain();
  const wallet = { bal: chain.tokenBal, esc: chain.escrow, hist: chain.hist };
  const recentActivity = wallet.hist.slice(0, 3);

  return (
    <div className="dashboard">
      <header className="dashboard-heading">
        <div>
          <p className="eyebrow">STUDENT OVERVIEW</p>
          <h1>Welcome back, {chain.myProfile?.name || short(chain.publicKey)}</h1>
          <p className="muted">Your learning, support, and rewards in one place.</p>
        </div>
        <span className="dashboard-status"><span /> Your study space</span>
      </header>

      <div className="dashboard-split">
        <aside className="dashboard-sidebar">
          <section className="panel balance-panel" aria-label="Wallet balance">
            <div className="panel-topline">
              <span className="eyebrow">TOTAL BALANCE</span>
              <span className="wallet-tag">STUDENT WALLET</span>
            </div>
            <p className="balance-amount num">{wallet.bal} <span>{TOKEN_SYMBOL}</span></p>
            <p className="balance-conversion">Devnet test balance</p>
            <div className="balance-footer">
              <div>
                <span className="eyebrow">IN ESCROW</span>
                <strong className="num">{wallet.esc} <small>{TOKEN_SYMBOL}</small></strong>
              </div>
              <button className="text-link" onClick={() => setTab("wallet")}>View wallet <span aria-hidden="true">→</span></button>
            </div>
          </section>

          <section className="panel momentum-panel" aria-labelledby="momentum-title">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">KEEP IT UP</p>
                <h2 id="momentum-title">Your momentum</h2>
              </div>
              <span className="momentum-mark" aria-hidden="true">✦</span>
            </div>
            <div className="momentum-row">
              <span className="momentum-icon streak-mark" aria-hidden="true">↗</span>
              <span><strong>3-day streak</strong><small>One step at a time</small></span>
              <span className="momentum-value">3 days</span>
            </div>
            <div className="momentum-row">
              <span className="momentum-icon freeze-mark" aria-hidden="true">1</span>
              <span><strong>Weekly freeze</strong><small>Available this week</small></span>
              <span className="momentum-value">1 left</span>
            </div>
          </section>

          <section className="panel activity-panel" aria-labelledby="activity-title">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">WALLET</p>
                <h2 id="activity-title">Recent activity</h2>
              </div>
              <button className="text-link" onClick={() => setTab("wallet")}>View all <span aria-hidden="true">→</span></button>
            </div>
            {recentActivity.length === 0 ? (
              <div className="activity-empty">
                <span className="activity-empty-icon" aria-hidden="true">↗</span>
                <div>
                  <strong>No activity yet</strong>
                  <p>Your wallet updates will appear here.</p>
                </div>
              </div>
            ) : (
              <div className="activity-list">
                {recentActivity.map((item, index) => (
                  <div className="activity-row" key={`${item.t}-${index}`}>
                    <span className="activity-dot" aria-hidden="true" />
                    <span>{item.t}</span>
                    <strong className="num">{item.a}</strong>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>

        <div className="dashboard-main">
          <section className="feature-panel">
            <div className="feature-copy">
              <p className="eyebrow">PAYSTUD LEARNING HUB</p>
              <h2>Build skills.<br />Earn as you learn.</h2>
              <p>Get peer support, make a study pack, and keep your progress moving forward.</p>
              <button className="primary-button" onClick={() => setTab("learn")}>
                Find a tutor <span aria-hidden="true">→</span>
              </button>
            </div>
            <div className="feature-art" aria-hidden="true">
              <span className="art-orbit orbit-one" />
              <span className="art-orbit orbit-two" />
              <span className="art-core">P</span>
              <span className="art-star star-one">✦</span>
              <span className="art-star star-two">✧</span>
            </div>
          </section>

          <section className="tools-section" aria-labelledby="tools-title">
            <div className="section-heading">
              <div>
                <p className="eyebrow">EXPLORE PAYSTUD</p>
                <h2 id="tools-title">Choose your next step</h2>
              </div>
              <span className="section-count">5 tools</span>
            </div>
            <div className="tool-list">
              <button className="tool-card" onClick={() => setTab("learn")}>
                <span className="tool-icon tutor-icon" aria-hidden="true">01</span>
                <span className="tool-copy">
                  <strong>Get help from a tutor</strong>
                  <small>Find peer support for a topic or course.</small>
                </span>
                <span className="tool-link">Explore <span aria-hidden="true">→</span></span>
              </button>
              <button className="tool-card" onClick={() => setTab("study")}>
                <span className="tool-icon study-icon" aria-hidden="true">02</span>
                <span className="tool-copy">
                  <strong>Practice with flashcards</strong>
                  <small>Turn your notes into focused study cards.</small>
                </span>
                <span className="tool-link">Create <span aria-hidden="true">→</span></span>
              </button>
              <button className="tool-card" onClick={() => setTab("study")}>
                <span className="tool-icon study-icon" aria-hidden="true">03</span>
                <span className="tool-copy">
                  <strong>Ask a question or find a study partner</strong>
                  <small>Get peer support and build accountability.</small>
                </span>
                <span className="tool-link">Connect <span aria-hidden="true">→</span></span>
              </button>
              <button className="tool-card" onClick={() => setTab("groups")}>
                <span className="tool-icon study-icon" aria-hidden="true">04</span>
                <span className="tool-copy">
                  <strong>Join a study community</strong>
                  <small>Chat, share updates, and study together.</small>
                </span>
                <span className="tool-link">Join <span aria-hidden="true">→</span></span>
              </button>
              <button className="tool-card" onClick={() => setTab("study")}>
                <span className="tool-icon tutor-icon" aria-hidden="true">05</span>
                <span className="tool-copy">
                  <strong>Try an interactive simulation</strong>
                  <small>Explore physics, chemistry, and biology labs.</small>
                </span>
                <span className="tool-link">Explore <span aria-hidden="true">→</span></span>
              </button>
            </div>
          </section>

          <aside className="escrow-note">
            <span className="note-icon" aria-hidden="true">i</span>
            <p><strong>Payments stay protected.</strong> Session funds are held in escrow until you confirm the work is complete.</p>
          </aside>
        </div>
      </div>
    </div>
  );
}
