import { useEffect, useState } from "react";
import { useChain } from "../ChainContext.jsx";
import SessionReview from "../SessionReview.jsx";
import { supabase } from "../supabaseClient.js";
import { useMessagingAuth } from "../useMessagingAuth.js";
import { DirectMessagePanel } from "../DirectMessages.jsx";
import Brand from "../Brand.jsx";
import Icon from "../icons.jsx";

export default function ChatPage({ sessionOfferAddress, threadId, title, onBack, onConversations }) {
  const { offers = [] } = useChain();
  const { session } = useMessagingAuth();
  const [reference, setReference] = useState(sessionOfferAddress || "");
  useEffect(() => {
    setReference(sessionOfferAddress || '');
    if (sessionOfferAddress) return;
    if (!threadId || !session || !supabase) return;
    let active = true;
    supabase.from('dm_threads').select('reference_id, kind').eq('id', threadId).maybeSingle().then(({ data }) => {
      if (active && data?.kind === 'tutor_session') setReference(data.reference_id);
    }).catch(() => {});
    return () => { active = false; };
  }, [threadId, session, sessionOfferAddress]);
  const offer = offers.find(item => item.address.toBase58() === reference);
  return (
    <div className="full-chat-page">
      <header className="full-chat-header">
        <div className="full-chat-brand" aria-label="PayStud private chat"><Brand /></div>
        <nav className="full-chat-navigation" aria-label="Chat navigation">
          <button className="btn btn-sm" type="button" onClick={onBack}><Icon name="back" size={16} />Back</button>
          <button className="btn btn-sm" type="button" onClick={onConversations}><Icon name="inbox" size={16} />Conversations</button>
        </nav>
      </header>
      <main className={`full-chat-content${offer ? " has-session-review" : ""}`}>
        {offer && <SessionReview key={offer.address.toBase58()} offer={offer} />}
        <DirectMessagePanel sessionOfferAddress={sessionOfferAddress} threadId={threadId} title={title} fullPage />
      </main>
    </div>
  );
}