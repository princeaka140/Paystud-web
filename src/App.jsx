import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useChain } from "./ChainContext.jsx";
import { paystudTxPath, short } from "./solana/config.js";
import { readCommunityData, subscribeToCommunity } from "./studyCommunity.js";
import Brand from "./Brand.jsx";
import Icon from "./icons.jsx";
import Groups from "./pages/Groups.jsx";
import Explore from "./pages/Explore.jsx";
import Home from "./pages/Home.jsx";
import Preview from "./pages/Preview.jsx";
import Learn from "./pages/Learn.jsx";
import Resources from "./pages/Resources.jsx";
import SignIn from "./pages/SignIn.jsx";
import Study from "./pages/Study.jsx";
import PaystudExplorer from "./pages/PaystudExplorer.jsx";
import TrackTransaction from "./pages/TrackTransaction.jsx";
import Teach from "./pages/Teach.jsx";
import Wallet from "./pages/Wallet.jsx";
import BookLoop from "./pages/BookLoop.jsx";
import AcademicBounties from "./pages/AcademicBounties.jsx";
import Conversations from "./pages/Conversations.jsx";

const TABS = [
  ["home", "Overview", "home", Home],
  ["explore", "Explore", "compass", Explore],
  ["resources", "Resources", "book", Resources],
  ["learn", "Find a tutor", "cap", Learn],
  ["teach", "Teach", "users", Teach],
  ["study", "Study tools", "cards", Study],
  ["conversations", "Conversations", "inbox", Conversations],
  ["groups", "Study groups", "chat", Groups],
  ["books", "Book Loop", "book", BookLoop],
  ["bounties", "Academic bounties", "cap", AcademicBounties],
  ["track", "Track a transaction", "search", TrackTransaction],
  ["wallet", "My wallet", "wallet", Wallet],
];
const ChatPage = lazy(() => import("./pages/ChatPage.jsx"));

function safeDecodePathPart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

function MenuToggle({ open, onClick, controls, buttonRef }) {
  return (
    <button ref={buttonRef} className="menu-control" type="button" aria-label={open ? "Close menu" : "Open menu"}
      aria-expanded={open} aria-controls={controls} onClick={onClick}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={open ? "m6 6 12 12M18 6 6 18" : "M4 7h16M4 12h16M4 17h16"} /></svg>
    </button>
  );
}

function ThemeToggle({ theme, onToggle }) {
  const dark = theme === "dark";
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button className="theme-control" type="button" aria-label={label} title={label} onClick={onToggle}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M5 5l1.4 1.4m11.2 11.2L19 19M2 12h2m16 0h2M5 19l1.4-1.4M17.6 6.4 19 5" /></>
          : <path d="M20.2 15.8A8.6 8.6 0 0 1 8.2 3.8 8.5 8.5 0 1 0 20.2 15.8Z" />}
      </svg>
    </button>
  );
}

export default function App() {
  const [tab, setTab] = useState(() => window.location.pathname.replace(/\/$/, "") === "/conversations" ? "conversations" : "home");
  const [studyMode, setStudyMode] = useState("flashcards");
  const [screen, setScreen] = useState("preview");
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [theme, setTheme] = useState(() => localStorage.getItem("paystud-theme") === "dark" ? "dark" : "light");
  const [hasOpenQuestion, setHasOpenQuestion] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const menuButton = useRef(null);
  const menu = useRef(null);
  const chain = useChain();
  const explorerMatch = pathname.match(/^\/paystud-explorer(?:\/(?:(address)\/)?([^/]+))?\/?$/i);
  const chatMatch = pathname.match(/^\/chat\/(session|thread)\/([^/]+)\/?$/i);
  const chatIdentifier = chatMatch ? safeDecodePathPart(chatMatch[2]) : "";
  const chatTitle = new URLSearchParams(window.location.search).get("title") || "Private chat";

  useEffect(() => {
    const handlePopState = () => {
      setPathname(window.location.pathname);
      if (window.location.pathname.replace(/\/$/, "") === "/conversations") setTab("conversations");
      else if (window.location.pathname === "/") setTab(window.history.state?.paystudTab || "home");
      setNavOpen(false);
      if (!window.location.hash) window.scrollTo(0, 0);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (chain.connected) {
      setScreen("preview");
      setNavOpen(false);
      window.scrollTo(0, 0);
    }
  }, [chain.connected]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("paystud-theme", theme);
    document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#11151b" : "#f7f8fa";
  }, [theme]);

  useEffect(() => {
    const update = () => {
      const owner = chain.publicKey?.toBase58();
      const { questions } = readCommunityData();
      setHasOpenQuestion(!!owner && questions.some((question) => question.ownerKey === owner && question.status === "open"));
    };
    update();
    return subscribeToCommunity(update);
  }, [chain.publicKey]);

  useEffect(() => {
    if (!navOpen) return;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        setNavOpen(false);
        menuButton.current?.focus();
      }
    };
    const closeOutside = (event) => {
      if (!menu.current?.contains(event.target) && !menuButton.current?.contains(event.target)) setNavOpen(false);
    };
    const firstLink = menu.current?.querySelector('[aria-current="page"]') || menu.current?.querySelector("a");
    firstLink?.focus({ preventScroll: true });
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [navOpen]);

  const navigate = (url, state = {}) => {
    window.history.pushState(state, "", url);
    setPathname(window.location.pathname);
    setNavOpen(false);
    window.scrollTo(0, 0);
  };
  const goHome = () => {
    if (window.location.pathname !== "/" || window.location.hash) navigate("/");
    setScreen("preview");
    setNavOpen(false);
    window.scrollTo(0, 0);
  };
  const openAuth = () => {
    if (explorerMatch) navigate("/");
    setScreen("signin");
    setNavOpen(false);
    window.scrollTo(0, 0);
  };
  const openExplorer = () => navigate("/Paystud-Explorer");
  const openExplorerTransaction = (signature) => navigate(paystudTxPath(signature));
  const goToTab = (key, mode) => {
    navigate(key === "conversations" ? "/conversations" : "/", { paystudTab: key });
    setTab(key);
    if (key === "study" && mode) setStudyMode(mode);
    setNavOpen(false);
    window.scrollTo(0, 0);
  };
  const openChat = ({ sessionOfferAddress, threadId, title }) => {
    const identifier = sessionOfferAddress || threadId;
    if (!identifier) return;
    const type = sessionOfferAddress ? "session" : "thread";
    const query = new URLSearchParams({ title: title || "Private chat" });
    navigate(`/chat/${type}/${encodeURIComponent(identifier)}?${query}`, { paystudChat: true, paystudReturnTab: tab });
  };
  const closeChat = () => {
    if (window.history.state?.paystudChat) {
      setTab(window.history.state.paystudReturnTab || "home");
      window.history.back();
    } else {
      navigate("/");
      setTab("home");
    }
  };
  const themeControl = <ThemeToggle theme={theme} onToggle={() => setTheme(theme === "light" ? "dark" : "light")} />;

  if (chatMatch && chain.connected) {
    if (!chatIdentifier) return <main className="full-chat-page full-chat-error"><p role="alert">This chat link is invalid.</p><button className="btn" type="button" onClick={closeChat}>Back to PayStud</button></main>;
    return (
      <Suspense fallback={<main className="full-chat-page"><p className="muted">Opening chat…</p></main>}>
        <ChatPage sessionOfferAddress={chatMatch[1].toLowerCase() === "session" ? chatIdentifier : undefined}
          threadId={chatMatch[1].toLowerCase() === "thread" ? chatIdentifier : undefined} key={`${chain.publicKey.toBase58()}-${chatMatch[1]}-${chatIdentifier}`} title={chatTitle} onBack={closeChat} onConversations={() => goToTab("conversations")} />
      </Suspense>
    );
  }

  if (explorerMatch || !chain.connected) {
    const isPreview = !explorerMatch && screen === "preview";
    return (
      <div className={`public-site${explorerMatch ? " explorer-site" : ""}`}>
        <a className="skip-link" href="#main-content">Skip to content</a>
        <header className="site-header">
          <div className="site-header-inner">
            <button className="brand-link" type="button" onClick={goHome} aria-label="PayStud home"><Brand /></button>
            {isPreview && (
              <nav ref={menu} className={`site-nav${navOpen ? " is-open" : ""}`} id="public-navigation" aria-label="Main navigation">
                <a href="#how-it-works" onClick={() => setNavOpen(false)}>How it works</a>
                <a href="#why" onClick={() => setNavOpen(false)}>Why Solana</a>
                <a href="#faq" onClick={() => setNavOpen(false)}>FAQ</a>
                <a href="/Paystud-Explorer" onClick={(event) => { if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); openExplorer(); }}>Explorer <Icon name="arrowUpRight" size={13} /></a>
              </nav>
            )}
            <div className="site-actions">
              {themeControl}
              {(isPreview || explorerMatch) && <button className="brand-action header-action" type="button" onClick={chain.connected ? goHome : openAuth}><Icon name="wallet" size={16} />{chain.connected ? "My workspace" : "Connect wallet"}</button>}
              {isPreview && <MenuToggle buttonRef={menuButton} open={navOpen} onClick={() => setNavOpen(!navOpen)} controls="public-navigation" />}
            </div>
          </div>
        </header>
        <main id="main-content" className="site-main">
          {explorerMatch
            ? <PaystudExplorer signature={explorerMatch[1] ? "" : safeDecodePathPart(explorerMatch[2] || "")} address={explorerMatch[1] ? safeDecodePathPart(explorerMatch[2] || "") : ""} onNavigate={navigate} onOpenTransaction={openExplorerTransaction} onCloseTransaction={openExplorer} />
            : isPreview
              ? <Preview onGetStarted={openAuth} onSeeMore={openExplorer} onOpenTransaction={openExplorerTransaction} />
              : <SignIn onBackToPreview={goHome} />}
        </main>
      </div>
    );
  }

  const profileName = chain.myProfile?.name || short(chain.publicKey);
  return (
    <div className="workspace">
      <a className="skip-link" href="#app">Skip to content</a>
      <aside ref={menu} className={`workspace-rail${navOpen ? " is-open" : ""}`} id="workspace-navigation">
        <button className="brand-link rail-brand" type="button" onClick={() => goToTab("home")} aria-label="PayStud home"><Brand /></button>
        <nav aria-label="Workspace navigation">
          {TABS.map(([key, label, icon]) => (
            <button className="rail-link" type="button" data-tab={key} key={key} aria-current={tab === key ? "page" : undefined} onClick={() => goToTab(key)}>
              <Icon name={icon} size={19} />{label}
            </button>
          ))}
        </nav>
        <button className="rail-explorer" type="button" onClick={openExplorer}><Icon name="layers" size={17} />Blockchain explorer <Icon name="arrowUpRight" size={14} /></button>
      </aside>
      <div className="workspace-body">
        <header className="workspace-bar">
          <div className="workspace-breadcrumb"><span>Workspace</span><Icon name="chevron" size={13} />{TABS.find(([key]) => key === tab)[1]}</div>
          <button className="brand-link workspace-mobile-brand" type="button" onClick={() => goToTab("home")} aria-label="PayStud home"><Brand /></button>
          <div className="workspace-actions">
            <span className="network-tag"><i aria-hidden="true" />Solana Devnet</span>{themeControl}
            <button type="button" className="account-control" onClick={() => goToTab("wallet")} aria-label={`Open wallet for ${profileName}`}>
              <span className={`account-avatar${hasOpenQuestion ? " is-question-active" : ""}`} title={hasOpenQuestion ? "Your question is awaiting a reply" : undefined}>{profileName[0].toUpperCase()}</span>
              <span>{profileName}</span>
            </button>
            <MenuToggle buttonRef={menuButton} open={navOpen} onClick={() => setNavOpen(!navOpen)} controls="workspace-navigation" />
          </div>
        </header>
        <main id="app" className="workspace-main" tabIndex="-1">
          {TABS.map(([key, , , Page]) => (
            <section key={key} hidden={tab !== key}>
              <Page key={["study", "books", "bounties", "conversations"].includes(key) ? chain.publicKey.toBase58() : key} active={tab === key} setTab={goToTab} onOpenChat={openChat} {...(key === "study" ? { mode: studyMode, setMode: setStudyMode } : {})} />
            </section>
          ))}
        </main>
      </div>
    </div>
  );
}
