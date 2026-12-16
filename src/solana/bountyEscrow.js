import BN from 'bn.js';
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { profilePda, offerPda, vaultPda } from './escrowAccounts.js';
import { PROGRAM_ID } from './config.js';

export const bountyEscrowOffer = escrow => offerPda(new PublicKey(escrow.tutor), escrow.offerId);
export const escrowTokenAccount = (mint, owner) => getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(owner));

export function bountyReserveLamports(value, rentTokenAccount, rentMarker) {
  const prizes = value.prizes || [{ from: 1, to: 1, amount: value.reward }];
  const winners = Math.max(1, Math.min(value.maxEntries, prizes.reduce((sum, tier) => sum + tier.to - tier.from + 1, 0)));
  return winners * (rentTokenAccount + rentMarker + 15000) + rentTokenAccount + 50000;
}

export function validateEscrowTerms(value) {
  const escrow = value.escrow;
  if (!escrow || escrow.version !== 1 || escrow.offerId !== '1') throw Error('Missing bounty escrow terms.');
  const tutor = new PublicKey(escrow.tutor);
  const coordinator = new PublicKey(escrow.coordinator);
  const gasWallet = new PublicKey(escrow.gasWallet);
  if (tutor.equals(coordinator) || gasWallet.equals(coordinator) || gasWallet.equals(tutor) || !bountyEscrowOffer(escrow).equals(new PublicKey(escrow.offer))) throw Error('Invalid bounty escrow accounts.');
  new PublicKey(escrow.mint);
  return escrow;
}

export async function buildBountyFunding(program, actor, value) {
  const escrow = validateEscrowTerms(value);
  const connection = program.provider.connection;
  const sponsor = new PublicKey(actor);
  const tutor = new PublicKey(escrow.tutor);
  const student = new PublicKey(escrow.coordinator);
  const mint = new PublicKey(escrow.mint);
  const reserveRent = await Promise.all([165, 0].map(size => connection.getMinimumBalanceForRentExemption(size)));
  const reserveLamports = bountyReserveLamports(value, reserveRent[0], reserveRent[1]);
  if (value.settlementReserveLamports !== undefined && value.settlementReserveLamports !== reserveLamports) throw Error('The settlement reserve does not match the prize tiers.');
  const offer = bountyEscrowOffer(escrow);
  const vault = vaultPda(offer);
  if (await connection.getAccountInfo(offer, 'finalized')) return { transactions: [], requiredLamports: 0, reserveLamports };
  const transactions = [];
  const hasProfile = !!await connection.getAccountInfo(profilePda(tutor), 'confirmed');
  const rent = await Promise.all([89, 208, 165, 0].map(size => connection.getMinimumBalanceForRentExemption(size)));
  const needed = (hasProfile ? 0 : rent[0]) + rent[1] + rent[2] + rent[3];
  const topUp = Math.max(0, needed - await connection.getBalance(tutor, 'confirmed'));
  const setup = new Transaction({ feePayer: sponsor });
  if (topUp) setup.add(SystemProgram.transfer({ fromPubkey: sponsor, toPubkey: tutor, lamports: topUp }));
  if (!hasProfile) setup.add(await program.methods.createProfile('PayStud bounty escrow').accounts({
    profile: profilePda(tutor), tutor, systemProgram: SystemProgram.programId,
  }).instruction());
  if (setup.instructions.length) transactions.push({ name: 'escrow-setup', transaction: setup });
  const studentToken = escrowTokenAccount(mint, student);
  const lock = new Transaction({ feePayer: sponsor });
  lock.add(SystemProgram.transfer({ fromPubkey: sponsor, toPubkey: new PublicKey(escrow.gasWallet), lamports: reserveLamports }));
  lock.add(createAssociatedTokenAccountIdempotentInstruction(sponsor, studentToken, student, mint));
  lock.add(await program.methods.createOffer(new BN(escrow.offerId), `bounty:${value.nonce}`, new BN(value.reward), new BN(value.deadline)).accounts({
    profile: profilePda(tutor), offer, vault, mint, tutor,
    tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
  }).instruction());
  lock.add(createTransferCheckedInstruction(escrowTokenAccount(mint, sponsor), mint, studentToken, sponsor, BigInt(value.reward), 6));
  lock.add(await program.methods.bookSession().accounts({
    offer, vault, studentToken, student, tokenProgram: TOKEN_PROGRAM_ID,
  }).instruction());
  transactions.push({ name: 'escrow-lock', transaction: lock });
  const ataRent = await connection.getAccountInfo(studentToken, 'confirmed') ? 0 : rent[2];
  return { transactions, requiredLamports: topUp + ataRent + reserveLamports, reserveLamports };
}

export async function inspectBountyEscrow(connection, program, bounty) {
  const escrow = validateEscrowTerms(bounty.value);
  const address = bountyEscrowOffer(escrow);
  const info = await connection.getAccountInfo(address, 'finalized');
  if (!info?.owner.equals(PROGRAM_ID)) throw Error('This bounty has no verified PayStud escrow.');
  const account = program.coder.accounts.decode('offer', info.data);
  if (String(account.tutor) !== escrow.tutor || String(account.student) !== escrow.coordinator ||
      String(account.mint) !== escrow.mint || account.price.toString() !== String(bounty.value.reward) ||
      account.scheduledAt.toString() !== String(bounty.value.deadline)) throw Error('The escrow does not match this bounty.');
  const status = Object.keys(account.status)[0];
  let balance = 0;
  if (status === 'booked' || status === 'delivered') {
    const tokens = await connection.getTokenAccountBalance(vaultPda(address), 'finalized');
    balance = Number(tokens.value.amount);
    if (tokens.value.decimals !== 6 || !Number.isSafeInteger(balance) || balance < bounty.value.reward) throw Error('The promised bounty prize pool is underfunded.');
  }
  return { address: address.toBase58(), status, balance, coordinator: escrow.coordinator };
}

export async function bountyEscrowRequest(action, input = {}) {
  const response = await fetch('/api/bounty-escrow', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...input }),
  });
  const body = await response.text();
  let result;
  try { result = body ? JSON.parse(body) : null; }
  catch { result = null; }
  if (!response.ok) {
    if (response.status === 404) throw Error('The local bounty escrow API route is not loaded. Restart the PayStud dev server and try again.');
    throw Error(result?.error || `The bounty escrow service returned an error (HTTP ${response.status}).`);
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw Error(`The bounty escrow service returned an empty or invalid response (HTTP ${response.status}). Check the local server logs and bounty escrow settings.`);
  }
  return result;
}
