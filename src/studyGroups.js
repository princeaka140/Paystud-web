import { supabase, supabaseConfigured } from "./supabaseClient.js";
import { readCommunityData } from "./studyCommunity.js";

const LEGACY_IMPORT_KEY_PREFIX = "paystud:groups-imported-to-cloud:v1:";
const MESSAGE_PAGE_SIZE = 50;

function requireSupabase() {
  if (!supabaseConfigured || !supabase) {
    throw new Error("Shared study groups need VITE_SUPABASE_URL and a Supabase publishable key.");
  }
}

function throwOnError(error) {
  if (error) throw error;
}

function timestampToIso(value) {
  const numeric = Number(value);
  const date = Number.isFinite(numeric) && numeric > 0 ? new Date(numeric) : new Date(value || Date.now());
  if (Number.isNaN(date.getTime())) throw new Error("A saved group timestamp is invalid.");
  return date.toISOString();
}

function mapMessage(row) {
  return {
    id: row.id,
    groupId: row.group_id,
    ownerKey: row.owner_wallet,
    ownerName: row.owner_name,
    text: row.body,
    createdAt: Date.parse(row.created_at),
  };
}

function mapGroups(groups, members) {
  const membersByGroup = new Map();
  for (const member of members) {
    const list = membersByGroup.get(member.group_id) || [];
    list.push(member);
    membersByGroup.set(member.group_id, list);
  }

  return groups.map((group) => {
    const groupMembers = membersByGroup.get(group.id) || [];
    return {
      id: group.id,
      name: group.name,
      topic: group.topic,
      ownerKey: group.owner_wallet,
      ownerName: group.owner_name,
      createdAt: Date.parse(group.created_at),
      memberKeys: groupMembers.map((member) => member.wallet_address),
      memberNames: Object.fromEntries(groupMembers.map((member) => [member.wallet_address, member.display_name])),
    };
  });
}

export async function listStudyGroups() {
  requireSupabase();
  const { data: groups, error: groupsError } = await supabase
    .from("study_groups")
    .select("id, name, topic, owner_wallet, owner_name, created_at")
    .order("created_at", { ascending: false });
  throwOnError(groupsError);

  if (!groups?.length) return [];
  const { data: members, error: membersError } = await supabase
    .from("study_group_members")
    .select("group_id, wallet_address, display_name")
    .in("group_id", groups.map((group) => group.id));
  throwOnError(membersError);
  return mapGroups(groups, members || []);
}

export async function importLegacyStudyGroups(walletAddress) {
  requireSupabase();
  if (!walletAddress) return;
  const importKey = `${LEGACY_IMPORT_KEY_PREFIX}${walletAddress}`;
  if (localStorage.getItem(importKey) === "complete") return;

  const groups = readCommunityData().groups;
  for (const group of groups) {
    const groupId = String(group.id || "");
    const ownerKey = String(group.ownerKey || "");
    const ownerName = String(group.ownerName || "Student").slice(0, 64);
    if (!groupId || ownerKey !== walletAddress || !group.name || !group.topic) continue;

    const { error: groupError } = await supabase.from("study_groups").upsert({
      id: groupId,
      name: String(group.name).slice(0, 48),
      topic: String(group.topic).slice(0, 64),
      owner_wallet: ownerKey,
      owner_name: ownerName,
      created_at: timestampToIso(group.createdAt),
    }, { onConflict: "id", ignoreDuplicates: true });
    throwOnError(groupError);

    const { error: memberError } = await supabase.from("study_group_members").upsert({
      group_id: groupId,
      wallet_address: walletAddress,
      display_name: ownerName,
    }, { onConflict: "group_id,wallet_address", ignoreDuplicates: true });
    throwOnError(memberError);

    const messages = (group.messages || []).filter((message) => message.id && message.ownerKey === walletAddress && message.text);
    if (messages.length) {
      const { error: messagesError } = await supabase.from("study_group_messages").upsert(
        messages.map((message) => ({
          id: String(message.id),
          group_id: groupId,
          owner_wallet: String(message.ownerKey),
          owner_name: String(message.ownerName || ownerName).slice(0, 64),
          body: String(message.text).slice(0, 1000),
          created_at: timestampToIso(message.createdAt),
        })),
        { onConflict: "id", ignoreDuplicates: true },
      );
      throwOnError(messagesError);
    }
  }

  localStorage.setItem(importKey, "complete");
}

export async function createStudyGroup({ id, name, topic, ownerWallet, ownerName }) {
  requireSupabase();
  const { data, error } = await supabase.rpc("create_study_group", {
    p_id: id,
    p_name: name,
    p_topic: topic,
    p_owner_wallet: ownerWallet,
    p_owner_name: ownerName,
  });
  throwOnError(error);
  return data;
}

export async function joinStudyGroup(groupId, walletAddress, displayName) {
  requireSupabase();
  const { error } = await supabase.from("study_group_members").upsert({
    group_id: groupId,
    wallet_address: walletAddress,
    display_name: displayName,
  }, { onConflict: "group_id,wallet_address", ignoreDuplicates: true });
  throwOnError(error);
}

export async function leaveStudyGroup(groupId, walletAddress) {
  requireSupabase();
  const { error } = await supabase
    .from("study_group_members")
    .delete()
    .eq("group_id", groupId)
    .eq("wallet_address", walletAddress);
  throwOnError(error);
}

export async function listStudyGroupMessages(groupId, before) {
  requireSupabase();
  let query = supabase
    .from("study_group_messages")
    .select("id, owner_wallet, owner_name, body, created_at")
    .eq("group_id", groupId);

  if (before) {
    query = query.or(`created_at.lt.${before.createdAt},and(created_at.eq.${before.createdAt},id.lt.${before.id})`);
  }

  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MESSAGE_PAGE_SIZE);
  throwOnError(error);

  const rows = data || [];
  return {
    messages: rows.map(mapMessage).reverse(),
    cursor: rows.length ? { createdAt: rows[rows.length - 1].created_at, id: rows[rows.length - 1].id } : before,
    hasOlder: rows.length === MESSAGE_PAGE_SIZE,
  };
}

export async function sendStudyGroupMessage({ groupId, ownerWallet, ownerName, text }) {
  requireSupabase();
  const { data, error } = await supabase
    .from("study_group_messages")
    .insert({
      group_id: groupId,
      owner_wallet: ownerWallet,
      owner_name: ownerName,
      body: text,
    })
    .select("id, owner_wallet, owner_name, body, created_at")
    .single();
  throwOnError(error);
  return mapMessage(data);
}

export { supabase, supabaseConfigured };
