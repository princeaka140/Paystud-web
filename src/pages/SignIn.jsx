import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import Icon from "../icons.jsx";
import LearningArt from "../LearningArt.jsx";

export default function SignIn({ onBackToPreview }) {
  const { setVisible } = useWalletModal();
  return (
    <section className="signin">
      <button className="inline-action signin-back" type="button" onClick={onBackToPreview}><Icon name="back" size={16} />Back to PayStud</button>
      <div className="signin-card">
        <div className="signin-art" aria-hidden="true"><div className="print-grid" /><LearningArt /></div>
        <div className="signin-content">
          <span className="network-tag"><i aria-hidden="true" />Solana devnet</span>
          <h1>Connect your wallet</h1>
          <p>Your wallet is your PayStud account. Connect to book a session, offer tutoring, or join your study group.</p>
          <button className="brand-action" type="button" onClick={() => setVisible(true)}><Icon name="wallet" size={18} />Choose a wallet <Icon name="arrow" size={17} /></button>
          <p className="signin-note"><Icon name="help" size={18} /><span>Select Devnet in Phantom, Solflare, or Trust Wallet. Sessions on this network use test tokens.</span></p>
        </div>
      </div>
    </section>
  );
}
