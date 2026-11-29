import { DirectMessagePanel } from "../DirectMessages.jsx";

export default function ChatPage({ sessionOfferAddress, threadId, title, onBack }) {
  return (
    <div className="full-chat-page">
      <header className="full-chat-header">
        <button className="btn btn-sm" type="button" onClick={onBack}>
          <span aria-hidden="true">←</span> Back to PayStud
        </button>
        <div className="full-chat-brand" aria-label="PayStud private chat">
          <span className="full-chat-brand-mark" aria-hidden="true">P</span>
          <strong>PayStud</strong>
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
