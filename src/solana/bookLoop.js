import bs58 from 'bs58';
import idl from '../idl/peer_tutor.json';
import { BOOK_MEMO_PREFIX, bookListing, parseBookMemo } from '../../shared/bookLoop.js';
import { createOffer } from './program.js';
import { PROGRAM_ID, TOKEN_DECIMALS, TOKEN_SYMBOL } from './config.js';

const detailsCache = new Map();
const memoProgram = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const createDiscriminator = idl.instructions.find(instruction => instruction.name === 'create_offer').discriminator;

export function giveBook(program, draft, name) {
  if (TOKEN_DECIMALS !== 6 || TOKEN_SYMBOL !== 'USDC') throw Error('Book Loop requires the configured devnet USDC token.');
  if (!program?.provider.publicKey) throw Error('Connect your wallet to list a book.');
  const profileName = Array.from(name.trim()).reduce((text, character) =>
    Buffer.byteLength(text + character, 'utf8') <= 32 ? text + character : text, '') || 'Student';
  return createOffer(program, { ...bookListing(draft), profileName });
}

export async function readBookDetails(connection, offer) {
  const key = connection.rpcEndpoint + ':' + offer.address.toBase58();
  if (detailsCache.has(key)) return detailsCache.get(key);
  let before;
  while (true) {
    const signatures = await connection.getSignaturesForAddress(offer.address, { limit: 50, before }, 'confirmed');
    if (!signatures.length) return null;
    for (const receipt of signatures) {
      if (receipt.err || (receipt.memo && !receipt.memo.includes(BOOK_MEMO_PREFIX))) continue;
      const transaction = await connection.getParsedTransaction(receipt.signature, {
        commitment: 'confirmed', maxSupportedTransactionVersion: 0,
      });
      if (!transaction || transaction.meta?.err) continue;
      const message = transaction.transaction.message;
      if (!message.accountKeys.some(account => account.signer && account.pubkey.equals(offer.tutor))) continue;
      const created = message.instructions.some(instruction => {
        if (!instruction.programId.equals(PROGRAM_ID) || !instruction.data ||
            !instruction.accounts?.[1]?.equals(offer.address)) return false;
        const data = bs58.decode(instruction.data);
        return createDiscriminator.every((byte, index) => data[index] === byte);
      });
      if (!created) continue;
      for (const instruction of message.instructions) {
        if (instruction.programId.toBase58() !== memoProgram) continue;
        const details = parseBookMemo(instruction.parsed, offer);
        if (details) {
          if (detailsCache.size >= 500) detailsCache.delete(detailsCache.keys().next().value);
          detailsCache.set(key, details);
          return details;
        }
      }
    }
    if (signatures.length < 50) return null;
    before = signatures[signatures.length - 1].signature;
  }
}
