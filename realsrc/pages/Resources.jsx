export default function Resources({ setTab }) {
  return (
    <div className="content-page">
      <header className="content-heading">
        <div>
          <p className="eyebrow">RESOURCES</p>
          <h1>Tools for your next study session</h1>
          <p className="muted">Practical ways to get support, review, and keep moving.</p>
        </div>
      </header>

      <div className="resource-list">
        <article className="resource-card panel">
          <span className="resource-number">01</span>
          <div className="resource-copy">
            <p className="eyebrow">STUDY TOOL</p>
            <h2>Turn your notes into flashcards</h2>
            <p>Build a focused review pack from your own class notes and work through it at your pace.</p>
          </div>
          <button className="secondary-button" onClick={() => setTab("study")}>Open StudyForge <span aria-hidden="true">→</span></button>
        </article>
        <article className="resource-card panel">
          <span className="resource-number">02</span>
          <div className="resource-copy">
            <p className="eyebrow">PEER SUPPORT</p>
            <h2>Get unstuck with a tutor</h2>
            <p>Describe what you are learning and find peer help for a focused study session.</p>
          </div>
          <button className="secondary-button" onClick={() => setTab("learn")}>Find a tutor <span aria-hidden="true">→</span></button>
        </article>
        <article className="resource-card panel">
          <span className="resource-number">03</span>
          <div className="resource-copy">
            <p className="eyebrow">PAYMENT PROTECTION</p>
            <h2>Understand your study wallet</h2>
            <p>Review your balance and see how session funds are held until you confirm the work is complete.</p>
          </div>
          <button className="secondary-button" onClick={() => setTab("wallet")}>View wallet <span aria-hidden="true">→</span></button>
        </article>
      </div>
    </div>
  );
}
