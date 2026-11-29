import { useWalletModal } from "@solana/wallet-adapter-react-ui";

export default function SignIn({ onBackToPreview }) {
  const { setVisible } = useWalletModal();
  return (
    <div className="auth-layout">
      <aside className="auth-intro">
        <button className="auth-back" type="button" onClick={onBackToPreview}>← Back to preview</button>
        <span className="brand-mark" aria-hidden="true">P</span>
        <p className="eyebrow">YOUR WALLET IS YOUR ACCOUNT</p>
        <h1>Learn together.<br />Grow together.</h1>
        <p>Join a peer-learning community built for students and tutors.</p>
      </aside>

      <section className="auth-panel panel" aria-labelledby="auth-title">
        <div className="auth-heading">
          <p className="eyebrow">GET STARTED</p>
          <h2 id="auth-title">Connect your wallet</h2>
          <p>No passwords. Connect a Solana wallet to book sessions, teach, and get paid. PayStud is running on Solana devnet, so no real money is used.</p>
        </div>
        <button className="auth-submit" type="button" onClick={() => setVisible(true)}>Connect wallet</button>
        <p className="auth-notice">Use Phantom, Solflare, or Trust Wallet and switch it to Devnet. You can be a student and a tutor with the same wallet.</p>
      </section>
    </div>
  );
}
