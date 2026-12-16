import { PublicKey } from '@solana/web3.js';
import { PROGRAM_ID } from './config.js';

export const profilePda = tutor => PublicKey.findProgramAddressSync([
  Buffer.from('profile'), tutor.toBuffer(),
], PROGRAM_ID)[0];
const u64le = value => {
  if (value && typeof value.toArrayLike === 'function') return value.toArrayLike(Buffer, 'le', 8);
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
};
export const offerPda = (tutor, offerId) => PublicKey.findProgramAddressSync([
  Buffer.from('offer'), tutor.toBuffer(), u64le(offerId),
], PROGRAM_ID)[0];
export const vaultPda = offer => PublicKey.findProgramAddressSync([
  Buffer.from('vault'), offer.toBuffer(),
], PROGRAM_ID)[0];
