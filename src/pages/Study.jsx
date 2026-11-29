import { lazy, Suspense, useEffect, useState } from "react";
import { generateFlashcards } from "../api.js";
import { useChain } from "../ChainContext.jsx";
import { readCommunityData, subscribeToCommunity, writeCommunityData } from "../studyCommunity.js";
import { recordStudyActivity } from "../studyProgress.js";
import { supabaseConfigured } from "../supabaseConfig.js";
import { short } from "../solana/config.js";
import SimulationBoard from "./SimulationLabs.jsx";

const MODES = [
  ["flashcards", "Flashcards"],
  ["questions", "Ask & answer"],
  ["partners", "Partners"],
  ["labs", "Simulation labs"],
];
const FAST_REPLY_WINDOW = 5 * 60 * 1000;
const BONUS_POINTS = 10;
const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function Flashcards({ notes, setNotes, cards, setCards, index, setIndex, flipped, setFlipped, known, setKnown, onStudyActivity }) {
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
    onStudyActivity();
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
    <section className="study-feature">
      <div className="study-feature-heading">
        <div><p className="eyebrow">STUDYFORGE</p><h2>Turn notes into flashcards</h2></div>
      </div>
      <p className="muted">Paste your notes. Cards come only from your notes.</p>
      <label className="study-field-label" htmlFor="fc-notes">Your notes</label>
      <textarea id="fc-notes" placeholder="Paste notes here, one idea per sentence" value={notes} onChange={(e) => setNotes(e.target.value)} />
      {error && <p className="coral" role="alert">{error}</p>}
      <button className="btn btn-primary" disabled={busy} onClick={forge}>{busy ? "Reading your notes…" : "Generate flashcards"}</button>
    </section>
  );

  if (index >= cards.length) return (
    <section className="study-feature fc-complete">
      <p className="eyebrow">DECK COMPLETE</p>
      <p className="num mint big">{Math.round((known / cards.length) * 100)}% mastered</p>
      <p className="muted">You marked {known} of {cards.length} cards as known.</p>
      <button className="btn btn-primary" onClick={reset}>Start a new pack</button>
    </section>
  );

  return (
    <section className="study-feature">
      <div className="study-feature-heading">
        <div><p className="eyebrow">STUDYFORGE</p><h2>Flashcards</h2></div>
        <span className="study-count">Card {index + 1} of {cards.length}</span>
      </div>
      <div className="steps">{cards.map((_, n) => <i key={n} className={n < index ? "on" : ""} />)}</div>
      <button className="fc" onClick={() => setFlipped(!flipped)}>{flipped ? cards[index].a : cards[index].q}</button>
      <p className="muted fc-hint">{flipped ? "Answer" : "Question"} · tap the card to flip</p>
      <div className="fc-actions">
        <button className="btn" onClick={() => next(false)}>Review again</button>
        <button className="btn btn-success" onClick={() => next(true)}>Got it</button>
      </div>
    </section>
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
    recordStudyActivity(ownerKey);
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
    recordStudyActivity(ownerKey);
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

function LocalPartnerBoard({ community, saveCommunity, ownerKey, ownerName }) {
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
    recordStudyActivity(ownerKey);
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

const SupabasePartnerBoard = lazy(() => import("./StudyMessaging.jsx").then((module) => ({
  default: module.SupabasePartnerBoard,
})));

function PartnerBoard(props) {
  if (!supabaseConfigured) return <LocalPartnerBoard {...props} />;
  return (
    <Suspense fallback={<p className="muted" role="status">Loading shared partner matching…</p>}>
      <SupabasePartnerBoard {...props} />
    </Suspense>
  );
}

export default function Study({ onOpenChat }) {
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
          flipped={flipped} setFlipped={setFlipped} known={known} setKnown={setKnown}
          onStudyActivity={() => recordStudyActivity(ownerKey)} />
      </div>
      {mode === "questions" && <QuestionBoard community={community} saveCommunity={saveCommunity} ownerKey={ownerKey} ownerName={ownerName} />}
      {mode === "partners" && (
        <PartnerBoard community={community} saveCommunity={saveCommunity} ownerKey={ownerKey} ownerName={ownerName} onOpenChat={onOpenChat} />
      )}
      {mode === "labs" && <SimulationBoard community={community} saveCommunity={saveCommunity} ownerKey={ownerKey} />}
      <p className="study-storage-note">
        {supabaseConfigured
          ? "Questions, points, and groups stay on this device. Partner matching and private messages use Supabase."
          : "Questions, points, partner requests, and groups are stored in this browser on this device. Set up Supabase to enable shared partner matching and private DMs."}
      </p>
    </div>
  );
}
