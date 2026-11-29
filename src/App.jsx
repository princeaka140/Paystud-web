import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useChain } from "./ChainContext.jsx";
import { paystudTxPath, short } from "./solana/config.js";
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
import { readCommunityData, subscribeToCommunity } from "./studyCommunity.js";

const TABS = [["home", "Home"], ["explore", "Explore"], ["resources", "Resources"], ["learn", "Tutors"], ["teach", "Teach"], ["study", "Study"], ["groups", "Groups"], ["track", "Track"], ["wallet", "Wallet"]];
const ChatPage = lazy(() => import("./pages/ChatPage.jsx"));

function safeDecodePathPart(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

function MenuToggle({ open, onClick, controls, label }) {
  return (
    <button
      className="mobile-menu-toggle"
      type="button"
      aria-label={open ? "Close menu" : "Open menu"}
      aria-expanded={open}
      aria-controls={controls}
      title={`${open ? "Close" : "Open"} ${label}`}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {open
          ? <path d="m6 6 12 12M18 6 6 18" />
          : <path d="M4 6h16M4 12h16M4 18h16" />}
      </svg>
    </button>
  );
}

function ThemeToggle({ theme, onToggle }) {
  const darkMode = theme === "dark";
  return (
    <button
      className="theme-toggle"
      type="button"
      aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
      aria-pressed={darkMode}
      title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
      onClick={onToggle}
    >
      {darkMode ? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20.2 15.8A8.6 8.6 0 0 1 8.2 3.8 8.5 8.5 0 1 0 20.2 15.8Z" />
        </svg>
      )}
    </button>
  );
}

export default function App() {
  const [tab, setTab] = useState("home");
  const [screen, setScreen] = useState("preview");
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const chain = useChain();
  const [theme, setTheme] = useState(() => localStorage.getItem("paystud-theme") === "dark" ? "dark" : "light");
  const [hasOpenQuestion, setHasOpenQuestion] = useState(false);
  const [compactHeader, setCompactHeader] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const previousScroll = useRef(0);
  const pages = { home: Home, explore: Explore, resources: Resources, learn: Learn, teach: Teach, study: Study, groups: Groups, track: TrackTransaction, wallet: Wallet };
  const explorerMatch = pathname.match(/^\/paystud-explorer(?:\/([^/]+))?\/?$/i);
  const isExplorerRoute = !!explorerMatch;
  const explorerSignature = explorerMatch?.[1] || "";
  const chatMatch = pathname.match(/^\/chat\/(session|thread)\/([^/]+)\/?$/i);
  const chatIdentifier = chatMatch ? safeDecodePathPart(chatMatch[2]) : "";
  const chatTitle = new URLSearchParams(window.location.search).get("title") || "Private chat";

  useEffect(() => {
    const handlePopState = () => {
      setPathname(window.location.pathname);
      window.scrollTo(0, 0);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // The wallet is the account: connected means inside the app.
  useEffect(() => {
    if (chain.connected) {
      setScreen((cur) => (cur === "app" ? cur : "app"));
      window.scrollTo(0, 0);
    } else {
      setScreen((cur) => (cur === "app" ? "preview" : cur));
    }
  }, [chain.connected]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("paystud-theme", theme);
  }, [theme]);

  useEffect(() => {
    const updateQuestionStatus = () => {
      const owner = chain.publicKey?.toBase58();
      const { questions } = readCommunityData();
      setHasOpenQuestion(!!owner && questions.some((question) => question.ownerKey === owner && question.status === "open"));
    };
    updateQuestionStatus();
    return subscribeToCommunity(updateQuestionStatus);
  }, [chain.publicKey]);

  useEffect(() => {
    if (screen !== "app") {
      setCompactHeader(false);
      return undefined;
    }

    const handleScroll = () => {
      const currentScroll = window.scrollY;
      if (currentScroll < 80) {
        setCompactHeader(false);
      } else if (currentScroll < previousScroll.current) {
        setCompactHeader(true);
      } else if (currentScroll > previousScroll.current) {
        setCompactHeader(false);
      }
      previousScroll.current = currentScroll;
    };

    previousScroll.current = window.scrollY;
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [screen]);

  useEffect(() => {
    if (!navOpen) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [navOpen]);

  const openAuth = () => {
    setNavOpen(false);
    if (window.location.pathname.toLowerCase().startsWith("/paystud-explorer")) {
      window.history.pushState({}, "", "/");
      setPathname("/");
    }
    setScreen("signin");
    window.scrollTo(0, 0);
  };

  const openExplorer = () => {
    window.history.pushState({}, "", "/Paystud-explorer");
    setPathname(window.location.pathname);
    window.scrollTo(0, 0);
  };

  const openExplorerTransaction = (signature) => {
    window.history.pushState({}, "", paystudTxPath(signature));
    setPathname(window.location.pathname);
    window.scrollTo(0, 0);
  };

  const openChat = ({ sessionOfferAddress, threadId, title }) => {
    const type = sessionOfferAddress ? "session" : "thread";
    const identifier = sessionOfferAddress || threadId;
    if (!identifier) return;
    const query = new URLSearchParams({ title: title || "Private chat" });
    window.history.pushState(
      { paystudChat: true, paystudReturnTab: tab },
      "",
      `/chat/${type}/${encodeURIComponent(identifier)}?${query.toString()}`,
    );
    setPathname(window.location.pathname);
    setNavOpen(false);
    window.scrollTo(0, 0);
  };

  const closeChat = () => {
    if (window.history.state?.paystudChat) {
      setTab(window.history.state.paystudReturnTab || "home");
      window.history.back();
      return;
    }
    window.history.pushState({}, "", "/");
    setPathname("/");
    setTab("home");
    window.scrollTo(0, 0);
  };

  const closeExplorerTransaction = () => {
    window.history.pushState({}, "", "/Paystud-Explorer");
    setPathname(window.location.pathname);
    window.scrollTo(0, 0);
  };

  const closeExplorer = () => {
    window.history.pushState({}, "", "/");
    setPathname("/");
    setScreen("preview");
    window.scrollTo(0, 0);
  };

  const toggleTheme = () => setTheme((currentTheme) => currentTheme === "light" ? "dark" : "light");

  if (isExplorerRoute) {
    return (
      <div className="public-shell">
        <header className="public-header">
          <div className="public-header-inner">
            <button className="brand public-brand" type="button" onClick={closeExplorer}>
              <span className="brand-mark" aria-hidden="true">P</span>
              <span>PayStud</span>
            </button>
            <span className="explorer-network-label">PAYSTUD EXPLORER · DEVNET</span>
            <div className="public-actions">
              <ThemeToggle theme={theme} onToggle={toggleTheme} />
              <button className="public-join" type="button" onClick={openAuth}>Connect wallet</button>
            </div>
          </div>
        </header>
        <main className="public-main">
          <PaystudExplorer
            signature={explorerSignature}
            onOpenTransaction={openExplorerTransaction}
            onCloseTransaction={closeExplorerTransaction}
          />
        </main>
      </div>
    );
  }

  if (chatMatch && chain.connected) {
    if (!chatIdentifier) {
      return (
        <main className="full-chat-page full-chat-error">
          <p role="alert">This chat link is invalid.</p>
          <button className="btn" type="button" onClick={closeChat}>Back to PayStud</button>
        </main>
      );
    }
    return (
      <Suspense fallback={<main className="full-chat-page"><p className="muted">Opening chat…</p></main>}>
        <ChatPage
          sessionOfferAddress={chatMatch[1].toLowerCase() === "session" ? chatIdentifier : undefined}
          threadId={chatMatch[1].toLowerCase() === "thread" ? chatIdentifier : undefined}
          title={chatTitle}
          onBack={closeChat}
        />
      </Suspense>
    );
  }

  if (screen !== "app" || !chain.connected) {
    return (
      <div className="public-shell">
        <header className="public-header">
          <div className="public-header-inner">
            <button className="brand public-brand" onClick={() => { setScreen("preview"); window.scrollTo(0, 0); }}>
              <span className="brand-mark" aria-hidden="true">P</span>
              <span>PayStud</span>
            </button>
            {screen === "preview" && (
              <nav className={`public-nav${navOpen ? " is-open" : ""}`} id="public-navigation" aria-label="Public navigation">
                <a href="/Paystud-explorer" onClick={(event) => { event.preventDefault(); setNavOpen(false); openExplorer(); }}>Blockchain Explorer</a>
                <a href="#how-it-works" onClick={() => setNavOpen(false)}>How it works</a>
                <a href="#why" onClick={() => setNavOpen(false)}>Why Solana</a>
                <a href="#faq" onClick={() => setNavOpen(false)}>FAQ</a>
              </nav>
            )}
            <div className="public-actions">
              <ThemeToggle theme={theme} onToggle={toggleTheme} />
              <button className="public-join" onClick={() => openAuth()}>Connect wallet</button>
              {screen === "preview" && (
                <MenuToggle open={navOpen} onClick={() => setNavOpen(!navOpen)} controls="public-navigation" label="navigation" />
              )}
            </div>
          </div>
        </header>
        <main className="public-main">
          {screen === "preview" ? (
            <Preview
              onGetStarted={() => openAuth()}
              onSignIn={() => openAuth()}
              onSeeMore={openExplorer}
              onOpenTransaction={openExplorerTransaction}
            />
          ) : (
            <SignIn onBackToPreview={() => { setScreen("preview"); window.scrollTo(0, 0); }} />
          )}
        </main>
      </div>
    );
  }

  return (
    <>
      <header className={`app-header${compactHeader ? " is-compact" : ""}`}>
        <div className="app-header-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">P</span>
            <span>PayStud</span>
          </div>
          <nav className={`app-nav${navOpen ? " is-open" : ""}`} id="app-navigation" aria-label="Main navigation">
            {TABS.map(([key, label]) => (
              <button key={key} className={tab === key ? "active" : ""} aria-current={tab === key ? "page" : undefined} onClick={() => { setTab(key); setNavOpen(false); window.scrollTo(0, 0); }}>
                {label}
              </button>
            ))}
            
          </nav>
          <div className="app-header-actions">
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <span className="demo-label">DEVNET</span>
            <span className="header-divider" aria-hidden="true" />
            <span className="profile-chip">
              <span
                className={`profile-avatar${hasOpenQuestion ? " is-question-active" : ""}`}
                title={hasOpenQuestion ? "Your question is awaiting a reply" : undefined}
                aria-label={hasOpenQuestion ? "Your question is awaiting a reply" : "Your profile"}
              >
                {(chain.myProfile?.name || "W")[0].toUpperCase()}
              </span>
              <span className="profile-details">
                <span className="profile-name">{chain.myProfile?.name || (chain.publicKey ? short(chain.publicKey) : "")}</span>
              </span>
            </span>
            <MenuToggle open={navOpen} onClick={() => setNavOpen(!navOpen)} controls="app-navigation" label="navigation" />
          </div>
        </div>
      </header>
      <main id="app" className={tab === "home" ? "home-layout" : tab === "groups" ? "groups-layout" : tab === "study" ? "study-layout" : "page-layout"}>
        
        {TABS.map(([key]) => {
          const Page = pages[key];
          return <section key={key} className={key === "home" ? "home-page" : ""} hidden={tab !== key}><Page setTab={setTab} onOpenChat={openChat} /></section>;
        })}
      </main>
    </>
  );
}
