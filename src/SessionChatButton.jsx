import { lazy, Suspense, useState } from "react";
import Icon from "./icons.jsx";

const DirectMessagePanel = lazy(() => import("./DirectMessages.jsx").then((module) => ({
  default: module.DirectMessagePanel,
})));

export function SessionChatButton({ offerAddress, label }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="session-chat">
      <button className="btn btn-sm" type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Icon name="chat" size={15} /> {open ? "Close chat" : label}
      </button>
      {open && (
        <Suspense fallback={<p className="muted" role="status">Loading private chat…</p>}>
          <DirectMessagePanel sessionOfferAddress={offerAddress} title={label} />
        </Suspense>
      )}
    </div>
  );
}
