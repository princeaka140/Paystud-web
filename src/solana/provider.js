import { AnchorProvider } from '@coral-xyz/anchor';
import { Transaction } from '@solana/web3.js';

// A finalized blockhash is visible to the RPC nodes used for preflight and by
// wallets. Carry its slot through submission so a lagging RPC cannot reject it.
export class PaystudProvider extends AnchorProvider {
  async sendAndConfirm(transaction, signers = [], options = this.opts) {
    if (!(transaction instanceof Transaction)) {
      return super.sendAndConfirm(transaction, signers, options);
    }
    const settings = { ...this.opts, ...options };
    for (let attempt = 0; attempt < 2; attempt++) {
      const { context, value: lifetime } = await this.connection.getLatestBlockhashAndContext('finalized');
      transaction.feePayer ??= this.wallet.publicKey;
      transaction.recentBlockhash = lifetime.blockhash;
      transaction.signatures = [];
      if (signers?.length) transaction.partialSign(...signers);
      const signed = await this.wallet.signTransaction(transaction);
      const validity = await this.connection.isBlockhashValid(lifetime.blockhash, {
        commitment: 'confirmed', minContextSlot: context.slot,
      });
      if (!validity.value) {
        if (attempt === 0) continue;
        throw new Error('The transaction expired during wallet approval. Try again and approve the new request in Phantom.');
      }

      let signature;
      try {
        signature = await this.connection.sendRawTransaction(signed.serialize(), {
          ...settings, preflightCommitment: 'confirmed', skipPreflight: false,
          minContextSlot: Math.max(context.slot, settings.minContextSlot ?? 0),
        });
      } catch (error) {
        // Only this explicit preflight rejection proves the transaction was not
        // broadcast. Network errors must keep their original signature intact.
        if (attempt === 0 && error?.transactionMessage === 'Blockhash not found') continue;
        throw error;
      }
      try {
        const confirmation = await this.connection.confirmTransaction({
          signature, blockhash: lifetime.blockhash,
          lastValidBlockHeight: lifetime.lastValidBlockHeight,
        }, settings.commitment ?? 'confirmed');
        if (confirmation.value.err) {
          throw new Error(`The transaction failed on devnet (${JSON.stringify(confirmation.value.err)}). Transaction ID ${signature}`);
        }
      } catch (error) {
        // Never re-sign after broadcast. The original transaction may still land.
        const failure = new Error(`Check transaction ${signature} before trying again. ${error.message}`);
        failure.signature = signature;
        throw failure;
      }
      return signature;
    }
  }
}
