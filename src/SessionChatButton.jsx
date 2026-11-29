import Icon from "./icons.jsx";

export function SessionChatButton({ offerAddress, label, onOpenChat }) {
  return (
    <div className="session-chat">
      <button
        className="btn btn-sm"
        type="button"
        onClick={() => onOpenChat?.({ sessionOfferAddress: offerAddress, title: label })}
      >
        <Icon name="chat" size={15} /> {label}
      </button>
    </div>
  );
}
