import { useEffect, useState } from "react";
import { useChain } from "../ChainContext.jsx";
import { short } from "../solana/config.js";
import { readCommunityData, subscribeToCommunity, writeCommunityData } from "../studyCommunity.js";

const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function Groups() {
  const { publicKey, myProfile } = useChain();
  const ownerKey = publicKey?.toBase58() || "local-student";
  const ownerName = myProfile?.name || (publicKey ? short(publicKey) : "Student");
  const [community, setCommunity] = useState(readCommunityData);
  const [activeGroupId, setActiveGroupId] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [messageDraft, setMessageDraft] = useState("");
  const [error, setError] = useState("");

  useEffect(() => subscribeToCommunity(() => setCommunity(readCommunityData())), []);
  const saveCommunity = (next) => {
    writeCommunityData(next);
    setCommunity(next);
  };

  const activeGroup = community.groups.find((group) => group.id === activeGroupId && group.memberKeys.includes(ownerKey));
  const joinedGroups = community.groups.filter((group) => group.memberKeys.includes(ownerKey));

  const createGroup = (event) => {
    event.preventDefault();
    if (!name.trim() || !topic.trim()) return setError("Add a group name and study focus.");
    const group = {
      id: makeId(),
      name: name.trim(),
      topic: topic.trim(),
      ownerKey,
      ownerName,
      memberKeys: [ownerKey],
      memberNames: { [ownerKey]: ownerName },
      messages: [],
      createdAt: Date.now(),
    };
    saveCommunity({ ...community, groups: [group, ...community.groups] });
    setActiveGroupId(group.id);
    setName("");
    setTopic("");
    setCreating(false);
    setError("");
  };

  const enterGroup = (group) => {
    if (!group.memberKeys.includes(ownerKey)) {
      saveCommunity({
        ...community,
        groups: community.groups.map((item) => item.id === group.id ? {
          ...item,
          memberKeys: [...item.memberKeys, ownerKey],
          memberNames: { ...item.memberNames, [ownerKey]: ownerName },
        } : item),
      });
    }
    setActiveGroupId(group.id);
    setMessageDraft("");
    setError("");
  };

  const leaveGroup = () => {
    if (!activeGroup) return;
    saveCommunity({
      ...community,
      groups: community.groups.map((group) => group.id === activeGroup.id ? {
        ...group,
        memberKeys: group.memberKeys.filter((key) => key !== ownerKey),
        memberNames: Object.fromEntries(Object.entries(group.memberNames || {}).filter(([key]) => key !== ownerKey)),
      } : group),
    });
    setActiveGroupId("");
    setMessageDraft("");
  };

  const sendMessage = (event) => {
    event.preventDefault();
    const text = messageDraft.trim();
    if (!activeGroup || !text) return;
    const message = { id: makeId(), ownerKey, ownerName, text, createdAt: Date.now() };
    saveCommunity({
      ...community,
      groups: community.groups.map((group) => group.id === activeGroup.id
        ? { ...group, messages: [...(group.messages || []), message] }
        : group),
    });
    setMessageDraft("");
    setError("");
  };

  const handleComposerKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  const messages = activeGroup?.messages || [];
  const memberNames = activeGroup?.memberNames || {};

  return (
    <div className="groups-page">
      <header className="groups-page-heading">
        <div>
          <p className="eyebrow">PAYSTUD COMMUNITIES</p>
          <h1>Study groups</h1>
          <p>Find your people, share ideas, and keep each other moving forward.</p>
        </div>
        <button className="violetbtn groups-create-button" type="button" onClick={() => { setCreating(!creating); setError(""); }}>
          {creating ? "Cancel" : "+ Create group"}
        </button>
      </header>

      {creating && (
        <form className="groups-create-panel" onSubmit={createGroup}>
          <div>
            <h2>Create a community</h2>
            <p>Choose a name and a study focus so learners know what the group is about.</p>
          </div>
          <div className="groups-create-fields">
            <label htmlFor="group-name">Group name
              <input id="group-name" maxLength={48} placeholder="e.g. Exam prep crew" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label htmlFor="group-topic">Study focus
              <input id="group-topic" maxLength={64} placeholder="e.g. Intro to biology" value={topic} onChange={(e) => setTopic(e.target.value)} />
            </label>
          </div>
          {error && <p className="coral" role="alert">{error}</p>}
          <button className="violetbtn" type="submit">Create group</button>
        </form>
      )}

      {activeGroup ? (
        <div className="groups-workspace">
          <aside className="groups-sidebar">
            <div className="groups-sidebar-heading"><strong>Your groups</strong><span>{joinedGroups.length}</span></div>
            {joinedGroups.map((group) => (
              <button
                type="button"
                className={`groups-list-item${group.id === activeGroup.id ? " is-active" : ""}`}
                key={group.id}
                onClick={() => { setActiveGroupId(group.id); setMessageDraft(""); }}
              >
                <span className="groups-avatar">{group.name[0]?.toUpperCase() || "G"}</span>
                <span><strong>{group.name}</strong><small>{group.topic}</small></span>
              </button>
            ))}
            <button type="button" className="groups-browse-button" onClick={() => setActiveGroupId("")}>Browse all groups</button>
          </aside>

          <section className="groups-conversation" aria-label={`${activeGroup.name} community`}>
            <header className="groups-conversation-header">
              <div className="groups-avatar">{activeGroup.name[0]?.toUpperCase() || "G"}</div>
              <div><h2>{activeGroup.name}</h2><p>{activeGroup.topic} · {activeGroup.memberKeys.length} members</p></div>
              <button type="button" className="groups-leave-button" onClick={leaveGroup}>Leave group</button>
            </header>
            <div className="groups-messages" role="log" aria-label={`${activeGroup.name} messages`} aria-live="polite">
              {messages.length === 0 ? (
                <div className="groups-empty-chat">
                  <span aria-hidden="true">✦</span>
                  <strong>Welcome to {activeGroup.name}</strong>
                  <p>Start the conversation with a question, resource, or study goal.</p>
                </div>
              ) : messages.map((message) => {
                const own = message.ownerKey === ownerKey;
                const author = message.ownerName || memberNames[message.ownerKey] || short(message.ownerKey);
                return (
                  <article className={`groups-message${own ? " is-own-message" : ""}`} key={message.id}>
                    {!own && <strong>{author}</strong>}
                    <p>{message.text}</p>
                    <time dateTime={new Date(message.createdAt).toISOString()}>
                      {new Date(message.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                    </time>
                  </article>
                );
              })}
            </div>
            <form className="groups-composer" onSubmit={sendMessage}>
              <textarea
                aria-label="Message to group"
                maxLength={1000}
                placeholder="Write a message… (Enter to send, Shift+Enter for a new line)"
                rows={2}
                value={messageDraft}
                onChange={(e) => setMessageDraft(e.target.value)}
                onKeyDown={handleComposerKeyDown}
              />
              <button className="violetbtn" type="submit" disabled={!messageDraft.trim()}>Send</button>
            </form>
          </section>

          <aside className="groups-members">
            <div className="groups-sidebar-heading"><strong>Members</strong><span>{activeGroup.memberKeys.length}</span></div>
            {activeGroup.memberKeys.map((key) => {
              const label = memberNames[key] || (key === ownerKey ? ownerName : short(key));
              return (
                <div className="groups-member" key={key}>
                  <span className="groups-avatar">{label[0]?.toUpperCase() || "S"}</span>
                  <span><strong>{label}</strong><small>{key === activeGroup.ownerKey ? "Group creator" : "Member"}</small></span>
                </div>
              );
            })}
          </aside>
        </div>
      ) : (
        <section className="groups-directory">
          <div className="groups-directory-heading">
            <div><p className="eyebrow">COMMUNITY DIRECTORY</p><h2>Find a group to join</h2></div>
            <span>{community.groups.length} groups</span>
          </div>
          {community.groups.length === 0 ? (
            <div className="groups-directory-empty">
              <span aria-hidden="true">✦</span>
              <h3>Your next study group starts here</h3>
              <p>Create a community and invite learners to study together.</p>
              <button className="violetbtn" type="button" onClick={() => setCreating(true)}>Create a group</button>
            </div>
          ) : (
            <div className="groups-directory-grid">
              {community.groups.map((group) => {
                const joined = group.memberKeys.includes(ownerKey);
                return (
                  <article className="groups-directory-card" key={group.id}>
                    <span className="groups-card-avatar">{group.name[0]?.toUpperCase() || "G"}</span>
                    <div className="groups-card-copy">
                      <h3>{group.name}</h3>
                      <p>{group.topic}</p>
                      <small>Started by {group.ownerName || short(group.ownerKey)} · {group.memberKeys.length} member{group.memberKeys.length === 1 ? "" : "s"}</small>
                    </div>
                    <button className={joined ? "alt" : "violetbtn"} type="button" onClick={() => enterGroup(group)}>
                      {joined ? "Open group" : "Join group"}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
      <p className="groups-storage-note">Groups and messages are stored in this browser on this device.</p>
    </div>
  );
}
