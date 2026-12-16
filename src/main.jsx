import "./polyfills.js";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import WalletProviders from "./WalletProviders.jsx";
import "./index.css";
import "./site.css";
import "./workspace.css";
import "./messaging.css";
import "./academicBounties.css";
createRoot(document.getElementById("root")).render(
  <WalletProviders>
    <App />
  </WalletProviders>
);
