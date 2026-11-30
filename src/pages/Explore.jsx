import Icon from "../icons.jsx";

const DESTINATIONS = [
  { tab: "learn", icon: "cap", tone: "violet", title: "Peer tutoring", text: "Browse session topics, check prices, and read tutor profiles.", action: "Browse tutors" },
  { tab: "groups", icon: "users", tone: "green", title: "Study groups", text: "Find a group working on your subject and join the conversation.", action: "Find a group" },
  { tab: "study", mode: "labs", icon: "flask", tone: "amber", title: "Simulation labs", text: "Test an idea by adjusting an experiment and comparing the results.", action: "Open labs" },
];

export default function Explore({ setTab }) {
  return (
    <div className="page">
      <header className="page-head"><div><h1>Explore</h1><p className="muted">Find a tutor, a study community, or a hands-on way to practice.</p></div></header>
      <div className="explore-grid">{DESTINATIONS.map(({ tab, mode, icon, tone, title, text, action }) => (
        <article className="surface explore-card" key={tab}>
          <div className={`explore-cover tone-${tone}`}><span><Icon name={icon} size={36} /></span></div>
          <div className="explore-copy"><h2>{title}</h2><p>{text}</p>
            <button type="button" className="inline-action" onClick={() => setTab(tab, mode)}>{action}<Icon name="arrow" size={15} /></button>
          </div>
        </article>
      ))}</div>
      <section className="catalog-note"><Icon name="book" size={21} /><div><h2>Course directory</h2><p>The course catalog is in development. Study resources are available now.</p></div>
        <button type="button" className="btn" onClick={() => setTab("resources")}>View resources</button>
      </section>
    </div>
  );
}
