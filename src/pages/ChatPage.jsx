import { DirectMessagePanel } from "../DirectMessages.jsx";
import Brand from "../Brand.jsx";
import Icon from "../icons.jsx";

export default function ChatPage({ sessionOfferAddress, threadId, title, onBack, onConversations }) {
  return (
    <div className="full-chat-page">
      <header className="full-chat-header">
        <div className="full-chat-brand" aria-label="PayStud private chat"><Brand /></div>
        <nav className="full-chat-navigation" aria-label="Chat navigation">
          <button className="btn btn-sm" type="button" onClick={onBack}><Icon name="back" size={16} />Back</button>
          <button className="btn btn-sm" type="button" onClick={onConversations}><Icon name="inbox" size={16} />Conversations</button>
        </nav>
      </header>
      <main className="full-chat-content">
        <DirectMessagePanel sessionOfferAddress={sessionOfferAddress} threadId={threadId} title={title} fullPage />
      </main>
    </div>
  );
}