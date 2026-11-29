export default function Explore({ setTab }) {
  return (
    <div className="content-page">
      <header className="content-heading">
        <div>
          <p className="eyebrow">EXPLORE</p>
          <h1>Find your next learning move</h1>
          <p className="muted">Discover subjects, courses, and peer tutors that fit your goals.</p>
        </div>
        <span className="catalog-badge">Course catalog</span>
      </header>

      <section className="catalog-empty panel">
        <span className="catalog-icon" aria-hidden="true">E</span>
        <p className="eyebrow">SUBJECTS COMING SOON</p>
        <h2>Your course directory is taking shape.</h2>
        <p>Course and subject categories will appear here once the catalog is ready.</p>
        <div className="catalog-actions">
          <button className="primary-button" onClick={() => setTab("learn")}>Hire a tutor <span aria-hidden="true">→</span></button>
          <button className="secondary-button" onClick={() => setTab("resources")}>Explore resources</button>
        </div>
      </section>
    </div>
  );
}
