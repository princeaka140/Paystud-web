import { useCallback, useEffect, useState } from "react";
import { useChain } from "../ChainContext.jsx";
import { short } from "../solana/config.js";
import { useMessagingAuth } from "../useMessagingAuth.js";
import {
  createStudyGroup,
  importLegacyStudyGroups,
  joinStudyGroup,
  leaveStudyGroup,
  listStudyGroupMessages,
  listStudyGroups,
  sendStudyGroupMessage,
  supabase,
  supabaseConfigured,
} from "../studyGroups.js";

const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export default function Groups() {
  const { publicKey, myProfile } = useChain();
  const { session, loading: authLoading, error: authError, signIn } = useMessagingAuth();
  const ownerKey = publicKey?.toBase58() || "";
  const ownerName = myProfile?.name || (publicKey ? short(publicKey) : "Student");
  const [groups, setGroups] = useState([]);
  const [messages, setMessages] = useState([]);
  const [messageCursor, setMessageCursor] = useState(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [activeGroupId, setActiveGroupId] = useState("");
  const [creating, setCreating] = useState(false);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [messageDraft, setMessageDraft] = useState("");
  const [error, setError] = useState("");

  const refreshGroups = useCallback(async () => {
    const updatedGroups = await listStudyGroups();
    setGroups(updatedGroups);
    return updatedGroups;
  }, []);

  useEffect(() => {
    let active = true;
    if (!supabaseConfigured || !supabase) {
      setError("Shared study groups need a configured Supabase project and publishable key.");
      setLoadingGroups(false);
      return undefined;
    }

    const loadGroups = async () => {
      try {
        if (session) await importLegacyStudyGroups(ownerKey);
        const updatedGroups = await listStudyGroups();
        if (active) {
          setGroups(updatedGroups);
          setError("");
        }
      } catch (loadError) {
        if (active) setError(`Couldn't load shared groups. Apply the shared study groups migration and check Supabase settings. ${loadError?.message || String(loadError)}`);
      } finally {
        if (active) setLoadingGroups(false);
      }
    };

    const channel = supabase
      .channel("paystud-public-study-groups")
      .on("postgres_changes", { event: "*", schema: "public", table: "study_groups" }, () => {
        loadGroups();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "study_group_members" }, () => {
        loadGroups();
      })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setError("Live group updates are unavailable. Check that the study group tables are enabled for Supabase Realtime.");
        }
      });

    loadGroups();
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [ownerKey, refreshGroups, session]);

  useEffect(() => {
    let active = true;
    if (!activeGroupId || !supabaseConfigured || !supabase) {
      setMessages([]);
      setMessageCursor(null);
      setHasOlderMessages(false);
      return undefined;
    }

    setMessages([]);
    setLoadingMessages(true);
    const loadMessages = async () => {
      try {
        const page = await listStudyGroupMessages(activeGroupId);
        if (active) {
          setMessages((current) => {
            const messagesById = new Map(page.messages.map((message) => [message.id, message]));
            current
              .filter((message) => message.groupId === activeGroupId)
              .forEach((message) => messagesById.set(message.id, message));
            return [...messagesById.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
          });
          setMessageCursor(page.cursor);
          setHasOlderMessages(page.hasOlder);
          setError("");
        }
      } catch (loadError) {
        if (active) setError(`Couldn't load group messages. ${loadError?.message || String(loadError)}`);
      } finally {
        if (active) setLoadingMessages(false);
      }
    };

    const channel = supabase
      .channel(`paystud-group-messages-${activeGroupId}`)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "study_group_messages",
        filter: `group_id=eq.${activeGroupId}`,
      }, ({ new: row }) => {
        const message = {
          id: row.id,
          groupId: row.group_id,
          ownerKey: row.owner_wallet,
          ownerName: row.owner_name,
          text: row.body,
          createdAt: Date.parse(row.created_at),
        };
        setMessages((current) => current.some((item) => item.id === message.id)
          ? current
          : [...current, message].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)));
      })
      .subscribe((status) => {
        if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT")) {
          setError("Live messages are unavailable. Check that group messages are enabled for Supabase Realtime.");
        }
      });

    loadMessages();
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [activeGroupId]);

  const activeGroup = groups.find((group) => group.id === activeGroupId && group.memberKeys.includes(ownerKey));
  const joinedGroups = groups.filter((group) => group.memberKeys.includes(ownerKey));

  const ensureMessagingSession = async () => {
    if (session) return true;
    if (!ownerKey) {
      setError("Connect a wallet before joining a group.");
      return false;
    }
    return !!(await signIn());
  };

  const createGroup = async (event) => {
    event.preventDefault();
    if (!name.trim() || !topic.trim()) return setError("Add a group name and study focus.");
    if (!ownerKey) return setError("Connect a wallet before creating a group.");
    if (!(await ensureMessagingSession())) return;
    setSaving(true);
    setError("");
    try {
      const id = makeId();
      await createStudyGroup({ id, name: name.trim(), topic: topic.trim(), ownerWallet: ownerKey, ownerName });
      await refreshGroups();
      setActiveGroupId(id);
      setName("");
      setTopic("");
      setCreating(false);
    } catch (createError) {
      setError(`Couldn't create the shared group. ${createError?.message || String(createError)}`);
    } finally {
      setSaving(false);
    }
  };

  const enterGroup = async (group) => {
    if (!ownerKey) return setError("Connect a wallet before joining a group.");
    if (!(await ensureMessagingSession())) return;
    setSaving(true);
    setError("");
    try {
      await joinStudyGroup(group.id, ownerKey, ownerName);
      await refreshGroups();
      setActiveGroupId(group.id);
      setMessageDraft("");
    } catch (joinError) {
      setError(`Couldn't join the group. ${joinError?.message || String(joinError)}`);
    } finally {
      setSaving(false);
    }
  };

  const leaveGroup = async () => {
    if (!activeGroup) return;
    if (!(await ensureMessagingSession())) return;
    setSaving(true);
    setError("");
    try {
      await leaveStudyGroup(activeGroup.id, ownerKey);
      await refreshGroups();
      setActiveGroupId("");
      setMessageDraft("");
    } catch (leaveError) {
      setError(`Couldn't leave the group. ${leaveError?.message || String(leaveError)}`);
    } finally {
      setSaving(false);
    }
  };

  const loadOlderMessages = async () => {
    if (!activeGroup || !messageCursor || loadingOlder) return;
    setLoadingOlder(true);
    setError("");
    try {
      const page = await listStudyGroupMessages(activeGroup.id, messageCursor);
      setMessages((current) => {
        const existing = new Set(current.map((message) => message.id));
        return [...page.messages.filter((message) => !existing.has(message.id)), ...current];
      });
      setMessageCursor(page.cursor);
      setHasOlderMessages(page.hasOlder);
    } catch (loadError) {
      setError(`Couldn't load earlier messages. ${loadError?.message || String(loadError)}`);
    } finally {
      setLoadingOlder(false);
    }
  };

  const sendMessage = async (event) => {
    event.preventDefault();
    const text = messageDraft.trim();
    if (!activeGroup || !text || saving) return;
    if (!(await ensureMessagingSession())) return;
    setSaving(true);
    setError("");
    try {
      const message = await sendStudyGroupMessage({ groupId: activeGroup.id, ownerWallet: ownerKey, ownerName, text });
      setMessages((current) => current.some((item) => item.id === message.id)
        ? current
        : [...current, message].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)));
      setMessageDraft("");
    } catch (sendError) {
      setError(`Couldn't send the message. ${sendError?.message || String(sendError)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleComposerKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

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

      {error && <p className="groups-sync-error" role="alert">{error}</p>}
      {authError && <p className="groups-sync-error" role="alert">{authError}</p>}
      {supabaseConfigured && ownerKey && !session && (
        <div className="groups-auth-notice">
          <p>Verify wallet ownership once to join groups and send messages. This uses a wallet signature, not an on-chain transaction.</p>
          <button type="button" className="violetbtn" onClick={() => signIn()} disabled={authLoading}>
            {authLoading ? "Verifying wallet…" : "Verify wallet"}
          </button>
        </div>
      )}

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
          <button className="violetbtn" type="submit" disabled={saving || !ownerKey || !supabaseConfigured}>
            {saving ? "Creating…" : "Create group"}
          </button>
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
              <button type="button" className="groups-leave-button" onClick={leaveGroup} disabled={saving}>
                {saving ? "Please wait…" : "Leave group"}
              </button>
            </header>
            <div className="groups-messages" role="log" aria-label={`${activeGroup.name} messages`} aria-live="polite">
              {hasOlderMessages && (
                <button className="groups-load-older" type="button" onClick={loadOlderMessages} disabled={loadingOlder}>
                  {loadingOlder ? "Loading earlier messages…" : "Load earlier messages"}
                </button>
              )}
              {loadingMessages ? (
                <p className="muted" role="status">Loading saved messages…</p>
              ) : messages.length === 0 ? (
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
              <button className="violetbtn" type="submit" disabled={!messageDraft.trim() || saving || !ownerKey}>
                {saving ? "Sending…" : "Send"}
              </button>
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
            <span>{groups.length} groups</span>
          </div>
          {loadingGroups ? (
            <p className="muted" role="status">Loading shared groups…</p>
          ) : groups.length === 0 ? (
            <div className="groups-directory-empty">
              <span aria-hidden="true">✦</span>
              <h3>Your next study group starts here</h3>
              <p>{supabaseConfigured ? "Create a community and invite learners to study together." : "Configure the shared community service to browse or create groups."}</p>
              <button className="violetbtn" type="button" onClick={() => setCreating(true)} disabled={!supabaseConfigured || !ownerKey}>Create a group</button>
            </div>
          ) : (
            <div className="groups-directory-grid">
              {groups.map((group) => {
                const joined = group.memberKeys.includes(ownerKey);
                return (
                  <article className="groups-directory-card" key={group.id}>
                    <span className="groups-card-avatar">{group.name[0]?.toUpperCase() || "G"}</span>
                    <div className="groups-card-copy">
                      <h3>{group.name}</h3>
                      <p>{group.topic}</p>
                      <small>Started by {group.ownerName || short(group.ownerKey)} · {group.memberKeys.length} member{group.memberKeys.length === 1 ? "" : "s"}</small>
                    </div>
                    <button className={joined ? "alt" : "violetbtn"} type="button" onClick={() => enterGroup(group)} disabled={saving || !ownerKey}>
                      {joined ? "Open group" : "Join group"}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}
      <p className="groups-storage-note">Public group chats sync live across devices and are saved so members can return to the conversation.</p>
    </div>
  );
}
