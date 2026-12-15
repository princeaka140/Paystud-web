// Restrict each query to the verified user. Read thread history with their existing RLS permissions.
export async function listConversations(client, userId, walletAddress, threadClient = client) {
  async function readPages(query) {
    const rows = [];
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await query().range(offset, offset + pageSize - 1);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < pageSize) return rows;
    }
  }

  const [threads, requests] = await Promise.all([
    readPages(() => threadClient.from("dm_threads")
      .select("id, kind, reference_id, participant_a, participant_b, created_at, dm_messages(body, sender_id, created_at)")
      .or(`participant_a.eq.${userId},participant_b.eq.${userId}`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .order("created_at", { referencedTable: "dm_messages", ascending: false })
      .limit(1, { referencedTable: "dm_messages" })),
    readPages(() => client.from("dm_message_requests")
      .select("id, offer_address, sender_wallet, recipient_wallet, initial_message, created_at")
      .eq("status", "pending")
      .or(`sender_wallet.eq.${walletAddress},recipient_wallet.eq.${walletAddress}`)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })),
  ]);

  const participantIds = [...new Set(threads.map(thread =>
    thread.participant_a === userId ? thread.participant_b : thread.participant_a))];
  const wallets = new Map();
  for (let offset = 0; offset < participantIds.length; offset += 200) {
    const { data, error } = await client.from("wallet_profiles")
      .select("user_id, wallet_address").in("user_id", participantIds.slice(offset, offset + 200));
    if (error) throw error;
    for (const profile of data || []) wallets.set(profile.user_id, profile.wallet_address);
  }

  return {
    threads: threads.map(thread => {
      const otherId = thread.participant_a === userId ? thread.participant_b : thread.participant_a;
      const latest = thread.dm_messages?.[0];
      return {
        id: thread.id,
        kind: thread.kind,
        referenceId: thread.reference_id,
        otherWallet: wallets.get(otherId) || "",
        createdAt: thread.created_at,
        lastMessage: latest ? { body: latest.body, createdAt: latest.created_at, fromMe: latest.sender_id === userId } : null,
      };
    }).sort((a, b) => Date.parse(b.lastMessage?.createdAt || b.createdAt) - Date.parse(a.lastMessage?.createdAt || a.createdAt)),
    requests: requests.map(request => ({
      id: request.id,
      offerAddress: request.offer_address,
      otherWallet: request.sender_wallet === walletAddress ? request.recipient_wallet : request.sender_wallet,
      incoming: request.recipient_wallet === walletAddress,
      message: request.initial_message,
      createdAt: request.created_at,
    })),
  };
}