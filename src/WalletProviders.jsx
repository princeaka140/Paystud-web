import { useMemo } from "react";
import { WalletAdapterNetwork } from "@solana/wallet-adapter-base";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { TrustWalletAdapter } from "@solana/wallet-adapter-trust";
import "@solana/wallet-adapter-react-ui/styles.css";
import { RPC_URL } from "./solana/config.js";
import { ChainProvider } from "./ChainContext.jsx";

const connectionConfig = { commitment: "confirmed" };

export default function WalletProviders({ children }) {
  const wallets = useMemo(() => [
    new PhantomWalletAdapter(),
    new SolflareWalletAdapter({ network: WalletAdapterNetwork.Devnet }),
    new TrustWalletAdapter(),
  ], []);
  return (
    <ConnectionProvider endpoint={RPC_URL} config={connectionConfig}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <ChainProvider>{children}</ChainProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
