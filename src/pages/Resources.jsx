import Icon from "../icons.jsx";

const RESOURCES = [
  { icon: "book", tone: "blue", title: "Find your next book in Book Loop", text: "Reserve a used book or pass yours to another student.", tab: "books", action: "Open Book Loop" },
  { icon: "cap", tone: "violet", title: "Turn academic achievements into rewards", text: "Explore sponsor bounties for teaching milestones, honours, and other academic achievements.", tab: "bounties", action: "Explore bounties" },
  { icon: "cards", tone: "violet", title: "Turn your notes into flashcards", text: "Build a review pack from your own class notes and work through it at your pace.", tab: "study", mode: "flashcards", action: "Open StudyForge" },
  { icon: "cap", tone: "green", title: "Work through a topic with a tutor", text: "Explore peer-led sessions and choose a tutor who can help with your subject.", tab: "learn", action: "Find a tutor" },
  { icon: "wallet", tone: "amber", title: "Understand your study wallet", text: "Check your balance, see which funds are in escrow, and review recent payments.", tab: "wallet", action: "View wallet" },
];

export default function Resources({ setTab }) {
  return (
    <div className="page">
      <header className="page-head"><div><h1>Study resources</h1><p className="muted">Tools for reviewing your notes, getting support, and managing session payments.</p></div></header>
      <div className="resource-list">{RESOURCES.map(({icon, tone, title, text, tab, mode, action}) => (
        <article className="surface resource-card" key={tab}>
          <span className={`tile-icon tone-${tone}`}><Icon name={icon} size={23} /></span>
          <div><h2>{title}</h2><p>{text}</p></div>
          <button type="button" className="btn" onClick={() => setTab(tab, mode)}>{action}<Icon name="arrow" size={15} /></button>
        </article>
      ))}</div>
    </div>
  );
}
