import { useEffect, useState } from "react";
import { generateFlashcards } from "../api.js";
import { useChain } from "../ChainContext.jsx";
import { readCommunityData, subscribeToCommunity, writeCommunityData } from "../studyCommunity.js";
import { short } from "../solana/config.js";

const MODES = [
  ["flashcards", "Flashcards"],
  ["questions", "Ask & answer"],
  ["partners", "Partners"],
  ["labs", "Simulation labs"],
];
const LAB_TYPES = [
  ["projectile", "Physics · Projectile motion"],
  ["dilution", "Chemistry · Dilution"],
  ["population", "Biology · Population growth"],
];
const FAST_REPLY_WINDOW = 5 * 60 * 1000;
const BONUS_POINTS = 10;
const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function Flashcards({ notes, setNotes, cards, setCards, index, setIndex, flipped, setFlipped, known, setKnown }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const forge = async () => {
    setBusy(true);
    setError("");
    try {
      const out = await generateFlashcards(notes);
      if (!out.length) throw new Error("Add a few full sentences of notes first.");
      setCards(out);
      setIndex(0);
      setKnown(0);
      setFlipped(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const next = (wasKnown) => {
    setKnown(known + (wasKnown ? 1 : 0));
    setIndex(index + 1);
    setFlipped(false);
  };
  const reset = () => {
    setCards([]);
    setIndex(0);
    setKnown(0);
  };

  if (!cards.length) return (
    <>
      <h2 className="violet">StudyForge</h2>
      <p className="muted">Paste your notes. Cards come only from your notes.</p>
      <textarea placeholder="Paste notes here, one idea per sentence" value={notes} onChange={(e) => setNotes(e.target.value)} />
      {error && <p className="coral" role="alert">{error}</p>}
      <button className="violetbtn" disabled={busy} onClick={forge}>{busy ? "Reading your notes…" : "Generate flashcards"}</button>
    </>
  );

  if (index >= cards.length) return (
    <>
      <h2>Deck complete</h2>
      <div className="card"><p className="num mint big">{Math.round((known / cards.length) * 100)}% mastered</p><button onClick={reset}>New pack</button></div>
    </>
  );

  return (
    <>
      <h2 className="violet">Flashcards</h2>
      <div className="steps">{cards.map((_, n) => <i key={n} className={n < index ? "on" : ""} />)}</div>
      <button className="fc" onClick={() => setFlipped(!flipped)}>{flipped ? cards[index].a : cards[index].q}</button>
      <p className="muted">Tap the card to flip.</p>
      <div className="row"><button className="alt" onClick={() => next(false)}>Review again</button><button className="go" onClick={() => next(true)}>Got it</button></div>
    </>
  );
}

function QuestionBoard({ community, saveCommunity, ownerKey, ownerName }) {
  const [draft, setDraft] = useState("");
  const [replyDrafts, setReplyDrafts] = useState({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const openQuestions = [...community.questions]
    .filter((question) => question.status === "open")
    .sort((a, b) => b.createdAt - a.createdAt);
  const myPoints = community.points[ownerKey] || 0;

  const ask = () => {
    const text = draft.trim();
    if (!text) return setError("Write your question first.");
    if (text.length > 500) return setError("Keep your question under 500 characters.");
    const question = {
      id: makeId(),
      ownerKey,
      ownerName,
      text,
      createdAt: Date.now(),
      status: "open",
      replies: [],
    };
    saveCommunity({ ...community, questions: [question, ...community.questions] });
    setDraft("");
    setError("");
    setNotice("Your question is live. Your profile will show a red alert until you resolve it.");
  };

  const reply = (question) => {
    const text = (replyDrafts[question.id] || "").trim();
    if (!text) return setError("Write a reply before sending.");
    if (question.ownerKey === ownerKey) return setError("You can't reply to your own question.");
    if (question.replies.some((item) => item.ownerKey === ownerKey)) return setError("You've already replied to this question.");

    const fast = Date.now() - question.createdAt <= FAST_REPLY_WINDOW;
    const updated = {
      ...question,
      replies: [...question.replies, {
        id: makeId(),
        ownerKey,
        ownerName,
        text,
        createdAt: Date.now(),
        bonus: fast ? BONUS_POINTS : 0,
      }],
    };
    saveCommunity({
      ...community,
      questions: community.questions.map((item) => item.id === question.id ? updated : item),
      points: fast
        ? { ...community.points, [ownerKey]: (community.points[ownerKey] || 0) + BONUS_POINTS }
        : community.points,
    });
    setReplyDrafts({ ...replyDrafts, [question.id]: "" });
    setError("");
    setNotice(fast ? `Fast reply! +${BONUS_POINTS} bonus points.` : "Reply posted.");
  };

  const resolve = (question) => {
    saveCommunity({
      ...community,
      questions: community.questions.map((item) => item.id === question.id ? { ...item, status: "resolved" } : item),
    });
    setNotice("Question marked resolved.");
  };

  return (
    <section className="study-feature">
      <div className="study-feature-heading">
        <div><p className="eyebrow">PEER SUPPORT</p><h2>Ask the community</h2></div>
        <span className="study-points">✦ {myPoints} points</span>
      </div>
      <p className="muted">Signal when you're stuck. Your profile glows red while your question is open. Helpful replies within five minutes earn {BONUS_POINTS} bonus points.</p>
      <label className="study-field-label" htmlFor="question-draft">What are you stuck on?</label>
      <textarea id="question-draft" className="study-question-input" maxLength={500} placeholder="Share the concept or step you need help with…" value={draft} onChange={(e) => setDraft(e.target.value)} />
      {error && <p className="coral" role="alert">{error}</p>}
      {notice && <p className="mint" role="status">{notice}</p>}
      <button className="violetbtn study-submit" onClick={ask}>Signal for help</button>

      <div className="study-feed-heading"><h3>Open questions</h3><span>{openQuestions.length}</span></div>
      {openQuestions.length === 0 && <div className="study-empty">No open questions right now. Ask one or check back later.</div>}
      {openQuestions.map((question) => {
        const own = question.ownerKey === ownerKey;
        const replied = question.replies.some((item) => item.ownerKey === ownerKey);
        const bonusAvailable = Date.now() - question.createdAt <= FAST_REPLY_WINDOW;
        return (
          <article className={`study-question${own ? " is-own-question" : ""}`} key={question.id}>
            <div className="study-question-meta">
              <span className="study-person"><i className={own ? "is-alert" : ""} />{question.ownerName || short(question.ownerKey)}</span>
              <time dateTime={new Date(question.createdAt).toISOString()}>{new Date(question.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time>
            </div>
            <p className="study-question-text">{question.text}</p>
            {question.replies.map((item) => (
              <div className="study-reply" key={item.id}>
                <strong>{item.ownerName || short(item.ownerKey)}</strong>
                <p>{item.text}</p>
                {item.bonus > 0 && <span>+{item.bonus} fast-reply points</span>}
              </div>
            ))}
            {own ? (
              <button className="alt study-inline-button" onClick={() => resolve(question)}>Mark resolved</button>
            ) : replied ? (
              <p className="muted study-inline-note">You've replied to this question.</p>
            ) : (
              <div className="study-reply-form">
                <label className="study-field-label" htmlFor={`reply-${question.id}`}>Your reply{bonusAvailable ? ` · +${BONUS_POINTS} if sent now` : ""}</label>
                <div className="study-reply-controls">
                  <input id={`reply-${question.id}`} maxLength={500} placeholder="Share a helpful explanation…" value={replyDrafts[question.id] || ""} onChange={(e) => setReplyDrafts({ ...replyDrafts, [question.id]: e.target.value })} />
                  <button className="alt" onClick={() => reply(question)}>Reply</button>
                </div>
              </div>
            )}
          </article>
        );
      })}
      {community.questions.some((question) => question.ownerKey === ownerKey && question.status === "resolved") && (
        <p className="study-resolved-note">Your resolved questions stay in your history.</p>
      )}
    </section>
  );
}

function PartnerBoard({ community, saveCommunity, ownerKey, ownerName }) {
  const [topic, setTopic] = useState("");
  const [error, setError] = useState("");
  const myRequest = community.pairRequests.find((request) => request.ownerKey === ownerKey);
  const openRequests = community.pairRequests.filter((request) => !request.pairedWithKey);
  const partner = myRequest?.pairedWithKey
    ? community.pairRequests.find((request) => request.ownerKey === myRequest.pairedWithKey)
    : null;

  const startSearch = () => {
    const focus = topic.trim();
    if (!focus) return setError("Add a subject or goal to match on.");
    if (myRequest) return setError("You already have an active partner request.");
    const request = { ownerKey, ownerName, topic: focus, createdAt: Date.now(), pairedWithKey: null };
    const match = community.pairRequests.find((item) =>
      item.ownerKey !== ownerKey &&
      !item.pairedWithKey &&
      item.topic.toLocaleLowerCase() === focus.toLocaleLowerCase()
    );
    const requests = [...community.pairRequests, request];
    if (match) {
      request.pairedWithKey = match.ownerKey;
      request.pairedWithName = match.ownerName;
      const matchIndex = requests.findIndex((item) => item.ownerKey === match.ownerKey);
      requests[matchIndex] = { ...requests[matchIndex], pairedWithKey: ownerKey, pairedWithName: ownerName };
    }
    saveCommunity({ ...community, pairRequests: requests });
    setError("");
    setTopic("");
  };

  const cancelSearch = () => {
    saveCommunity({ ...community, pairRequests: community.pairRequests.filter((request) => request.ownerKey !== ownerKey) });
  };

  return (
    <section className="study-feature">
      <div className="study-feature-heading">
        <div><p className="eyebrow">STAY ACCOUNTABLE</p><h2>Find a study partner</h2></div>
        <span className="study-count">{openRequests.length} looking</span>
      </div>
      <p className="muted">Pair up with someone focused on the same subject and keep each other on track.</p>
      {partner ? (
        <div className="study-match-card">
          <span className="study-match-icon" aria-hidden="true">↔</span>
          <div><strong>You're paired with {partner.ownerName || short(partner.ownerKey)}</strong><p>Studying: {myRequest.topic}</p></div>
        </div>
      ) : myRequest ? (
        <div className="study-match-card is-waiting">
          <span className="study-match-icon" aria-hidden="true">…</span>
          <div><strong>Looking for a partner</strong><p>Topic: {myRequest.topic}. A learner with the same focus can match with you.</p></div>
          <button className="alt" onClick={cancelSearch}>Cancel</button>
        </div>
      ) : (
        <div className="study-form-row">
          <label className="study-field-label" htmlFor="partner-topic">Subject or goal</label>
          <div className="study-reply-controls">
            <input id="partner-topic" maxLength={64} placeholder="e.g. Organic chemistry" value={topic} onChange={(e) => setTopic(e.target.value)} />
            <button className="violetbtn" onClick={startSearch}>Find a match</button>
          </div>
        </div>
      )}
      {error && <p className="coral" role="alert">{error}</p>}
      <div className="study-feed-heading"><h3>Looking for a partner</h3><span>{openRequests.length}</span></div>
      {openRequests.map((request) => (
        <article className="study-list-row" key={request.ownerKey}>
          <div><strong>{request.ownerName || short(request.ownerKey)}</strong><p>{request.topic}</p></div>
          {request.ownerKey === ownerKey ? <span className="study-you-tag">You</span> : <span className="muted">Waiting for a match</span>}
        </article>
      ))}
      <p className="study-storage-note">Partner requests are saved on this device; matching across devices needs a shared service.</p>
    </section>
  );
}

function SimulationBoard({ community, saveCommunity, ownerKey }) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState("projectile");
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [angle, setAngle] = useState(45);
  const [velocity, setVelocity] = useState(20);
  const [water, setWater] = useState(100);
  const [growth, setGrowth] = useState(8);
  const selectedLab = community.labs.find((lab) => lab.id === selectedId) || community.labs[0] || null;

  const createLab = () => {
    if (!title.trim()) return setError("Give your lab a name.");
    const lab = { id: makeId(), title: title.trim(), type, ownerKey, createdAt: Date.now() };
    saveCommunity({ ...community, labs: [lab, ...community.labs] });
    setSelectedId(lab.id);
    setTitle("");
    setError("");
  };

  const range = velocity * velocity * Math.sin((2 * angle * Math.PI) / 180) / 9.81;
  const trajectory = Array.from({ length: 31 }, (_, index) => {
    const t = index / 30;
    const x = 20 + t * 260;
    const y = 145 - 100 * 4 * t * (1 - t) * Math.sin((angle * Math.PI) / 180);
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  const concentration = 100 / (100 + water);
  const population = Array.from({ length: 9 }, (_, generation) => 100 * ((1 + growth / 100) ** generation));
  const maxPopulation = population[population.length - 1];
  const populationPath = population.map((value, index) => {
    const x = 20 + index * 32;
    const y = 150 - (value / maxPopulation) * 122;
    return `${index === 0 ? "M" : "L"}${x},${y.toFixed(1)}`;
  }).join(" ");
  const labType = selectedLab?.type;

  return (
    <section className="study-feature">
      <div className="study-feature-heading">
        <div><p className="eyebrow">PRACTICE THE CONCEPT</p><h2>Simulation labs</h2></div>
        <span className="study-count">{community.labs.length} labs</span>
      </div>
      <p className="muted">Build a small interactive experiment and see how changing the inputs changes the outcome.</p>
      <div className="study-lab-builder">
        <label className="study-field-label" htmlFor="lab-title">Lab name</label>
        <input id="lab-title" maxLength={48} placeholder="e.g. Testing launch angles" value={title} onChange={(e) => setTitle(e.target.value)} />
        <label className="study-field-label" htmlFor="lab-type">Simulation</label>
        <select id="lab-type" value={type} onChange={(e) => setType(e.target.value)}>
          {LAB_TYPES.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
        {error && <p className="coral" role="alert">{error}</p>}
        <button className="violetbtn" onClick={createLab}>Create simulation lab</button>
      </div>

      {community.labs.length > 0 && (
        <div className="study-lab-picker" role="group" aria-label="Your simulation labs">
          {community.labs.map((lab) => (
            <button className={selectedLab?.id === lab.id ? "is-selected" : ""} key={lab.id} onClick={() => setSelectedId(lab.id)}>
              {lab.title}<small>{LAB_TYPES.find(([value]) => value === lab.type)?.[1]}</small>
            </button>
          ))}
        </div>
      )}

      {!selectedLab ? (
        <div className="study-empty">Create a lab above to start experimenting.</div>
      ) : (
        <div className="study-simulation">
          <div className="study-simulation-heading">
            <div><p className="eyebrow">ACTIVE EXPERIMENT</p><h3>{selectedLab.title}</h3></div>
            <span>{LAB_TYPES.find(([value]) => value === selectedLab.type)?.[1]}</span>
          </div>
          {labType === "projectile" && (
            <>
              <p className="muted">Explore how launch speed and angle affect a projectile's range (idealized, no air resistance).</p>
              <div className="study-range-row"><label htmlFor="lab-angle">Launch angle <strong>{angle}°</strong></label><input id="lab-angle" type="range" min="15" max="75" value={angle} onChange={(e) => setAngle(Number(e.target.value))} /></div>
              <div className="study-range-row"><label htmlFor="lab-velocity">Launch speed <strong>{velocity} m/s</strong></label><input id="lab-velocity" type="range" min="10" max="30" value={velocity} onChange={(e) => setVelocity(Number(e.target.value))} /></div>
              <svg className="study-chart" viewBox="0 0 300 170" role="img" aria-label={`Projectile trajectory, range ${range.toFixed(1)} meters`}>
                <path className="study-chart-grid" d="M20 20V145H285M20 105H285M20 65H285" />
                <path className="study-chart-line" d={trajectory} />
                <circle className="study-chart-point" cx="280" cy="145" r="4" />
              </svg>
              <p className="study-result"><strong>Estimated range:</strong> {range.toFixed(1)} m</p>
            </>
          )}
          {labType === "dilution" && (
            <>
              <p className="muted">Dilute 100 mL of a 1.0 M stock solution with water and observe the concentration.</p>
              <div className="study-range-row"><label htmlFor="lab-water">Water added <strong>{water} mL</strong></label><input id="lab-water" type="range" min="0" max="900" step="10" value={water} onChange={(e) => setWater(Number(e.target.value))} /></div>
              <div className="study-beaker-wrap">
                <div className="study-beaker" aria-label={`Solution concentration ${concentration.toFixed(2)} molar`}>
                  <div style={{ height: `${Math.min(90, 22 + water / 12)}%` }} />
                </div>
                <p className="study-result"><strong>New concentration:</strong> {concentration.toFixed(2)} M</p>
              </div>
            </>
          )}
          {labType === "population" && (
            <>
              <p className="muted">Model a population starting at 100 organisms with a steady growth rate.</p>
              <div className="study-range-row"><label htmlFor="lab-growth">Growth per generation <strong>{growth}%</strong></label><input id="lab-growth" type="range" min="1" max="20" value={growth} onChange={(e) => setGrowth(Number(e.target.value))} /></div>
              <svg className="study-chart" viewBox="0 0 300 170" role="img" aria-label="Population growth over eight generations">
                <path className="study-chart-grid" d="M20 20V150H285M20 106H285M20 63H285" />
                <path className="study-chart-line" d={populationPath} />
              </svg>
              <p className="study-result"><strong>Population after 8 generations:</strong> {Math.round(population[8])} organisms</p>
            </>
          )}
        </div>
      )}
      <p className="study-storage-note">Labs are saved on this device and can be reopened here.</p>
    </section>
  );
}

export default function Study() {
  const { publicKey, myProfile } = useChain();
  const ownerKey = publicKey?.toBase58() || "local-student";
  const ownerName = myProfile?.name || (publicKey ? short(publicKey) : "Student");
  const [mode, setMode] = useState("flashcards");
  const [notes, setNotes] = useState("");
  const [cards, setCards] = useState([]);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState(0);
  const [community, setCommunity] = useState(readCommunityData);

  useEffect(() => subscribeToCommunity(() => setCommunity(readCommunityData())), []);
  const saveCommunity = (next) => {
    writeCommunityData(next);
    setCommunity(next);
  };

  return (
    <div className="study-hub">
      <header className="study-hub-heading">
        <p className="eyebrow">YOUR STUDY SPACE</p>
        <h1>Learn, together</h1>
        <p className="muted">Practice concepts, ask for help, and make progress with other students.</p>
      </header>
      <nav className="study-mode-nav" aria-label="Study tools">
        {MODES.map(([key, label]) => (
          <button type="button" className={mode === key ? "is-active" : ""} aria-current={mode === key ? "page" : undefined} key={key} onClick={() => setMode(key)}>
            {label}
          </button>
        ))}
      </nav>
      <div className="study-mode-content" hidden={mode !== "flashcards"}>
        <Flashcards notes={notes} setNotes={setNotes} cards={cards} setCards={setCards} index={index} setIndex={setIndex}
          flipped={flipped} setFlipped={setFlipped} known={known} setKnown={setKnown} />
      </div>
      {mode === "questions" && <QuestionBoard community={community} saveCommunity={saveCommunity} ownerKey={ownerKey} ownerName={ownerName} />}
      {mode === "partners" && (
        <PartnerBoard community={community} saveCommunity={saveCommunity} ownerKey={ownerKey} ownerName={ownerName} />
      )}
      {mode === "labs" && <SimulationBoard community={community} saveCommunity={saveCommunity} ownerKey={ownerKey} />}
      <p className="study-storage-note">Questions, points, partner requests, and groups are stored in this browser on this device.</p>
    </div>
  );
}
