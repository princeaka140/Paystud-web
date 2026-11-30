import { DirectMessagePanel } from "../DirectMessages.jsx";
import Brand from "../Brand.jsx";

export default function ChatPage({ sessionOfferAddress, threadId, title, onBack }) {
  return (
    <div className="full-chat-page">
      <header className="full-chat-header">
        <button className="btn btn-sm" type="button" onClick={onBack}>
          <span aria-hidden="true">←</span> Back to PayStud
        </button>
        <div className="full-chat-brand" aria-label="PayStud private chat">
          <Brand />
          <span className="muted">Private chat</span>
        </div>
      </header>
      <main className="full-chat-content">
        <DirectMessagePanel
          sessionOfferAddress={sessionOfferAddress}
          threadId={threadId}
          title={title}
          fullPage
        />
      </main>
    </div>
  );
}
