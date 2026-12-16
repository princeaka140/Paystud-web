import { Program, BN } from "@coral-xyz/anchor";
import { PaystudProvider } from "./provider.js";
import { PublicKey, SystemProgram, Keypair, TransactionInstruction } from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
} from "@solana/spl-token";
import idl from "../idl/peer_tutor.json";
import { profilePda, offerPda, vaultPda } from './escrowAccounts.js';
import { PROGRAM_ID, PAYMENT_MINT, toUnits } from "./config.js";
import { readTutorNames } from "./tutorMetadata.js";
import { prepareDocument, writeDocument } from "./chainDocuments.js";
import { isBookOffer } from "../../shared/bookLoop.js";

// Read-only wallet so we can list offers before anyone connects.
const readOnlyWallet = () => {
  const kp = Keypair.generate();
  return { publicKey: kp.publicKey, signTransaction: async (t) => t, signAllTransactions: async (t) => t };
};

export function getProgram(connection, wallet) {
  const provider = new PaystudProvider(connection, wallet || readOnlyWallet(), {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new Program(idl, provider);
}

export { profilePda, offerPda, vaultPda } from './escrowAccounts.js';
const ata = (mint, owner) => getAssociatedTokenAddressSync(mint, owner);

// ---- Reading ----
export const statusOf = (account) => Object.keys(account.status)[0]; // open | booked | delivered | completed | refunded

const mapOffer = ({ publicKey, account: a }) => ({
  address: publicKey,
  tutor: a.tutor,
  student: a.student,
  mint: a.mint,
  offerId: a.offerId,
  topic: a.topic,
  price: a.price.toNumber(),
  scheduledAt: a.scheduledAt.toNumber(),
  deliveredAt: a.deliveredAt.toNumber(),
  status: statusOf(a),
  rated: a.rated,
});

const mapProfile = (p) => ({
  name: p.name,
  sessions: p.sessionsCompleted,
  ratingCount: p.ratingCount,
  rating: p.ratingCount ? p.totalRating / p.ratingCount : 0,
});

export async function fetchOffers(program) {
  const all = await program.account.offer.all();
  return all.map(mapOffer).sort((x, y) => y.scheduledAt - x.scheduledAt);
}

export async function fetchProfiles(program) {
  const all = await program.account.tutorProfile.all();
  const names = await readTutorNames(program.provider.connection);
  const map = {};
  for (const { account: p } of all) {
    map[p.authority.toBase58()] = { ...mapProfile(p), name: names[p.authority.toBase58()] || p.name };
  }
  return map;
}

export async function fetchTutorDetails(program, tutor) {
  const [profileInfo, tutorOffers] = await Promise.all([
    program.provider.connection.getAccountInfo(profilePda(tutor), "confirmed"),
    program.account.offer.all([{ memcmp: { offset: 8, bytes: tutor.toBase58() } }]),
  ]);
  const profile = profileInfo
    ? mapProfile(await program.account.tutorProfile.fetch(profilePda(tutor)))
    : null;
  const offers = tutorOffers.map(mapOffer).filter((offer) => !isBookOffer(offer)).sort((a, b) => b.scheduledAt - a.scheduledAt);
  if (profile) profile.name = (await readTutorNames(program.provider.connection))[tutor.toBase58()] || profile.name;
  if (profile) profile.sessions = offers.filter((offer) => offer.status === "completed").length;
  return { profile, offers };
}

export async function fetchOfferAtAddress(program, address) {
  const account = await program.account.offer.fetch(address);
  return mapOffer({ publicKey: address, account });
}

export const isOfferAccountData = (data) => {
  const discriminator = idl.accounts.find((account) => account.name === "Offer")?.discriminator;
  return Boolean(discriminator && discriminator.every((byte, index) => data[index] === byte));
};

// ---- Writing (each returns the transaction signature) ----
export const createProfile = (program, name) => {
  const tutor = program.provider.publicKey;
  return program.methods
    .createProfile(name)
    .accounts({ profile: profilePda(tutor), tutor, systemProgram: SystemProgram.programId })
    .rpc();
};

export const createOffer = async (program, { topic, price, scheduledAt, memo, profileName, description = "" }) => {
  const tutor = program.provider.publicKey;
  const offerId = new BN(Date.now());
  const offer = offerPda(tutor, offerId);
  if (description.trim().length > 3000) throw Error('Describe your service within 3,000 characters.');
  const instructions = [];
  if (profileName && !await program.provider.connection.getAccountInfo(profilePda(tutor), "confirmed")) {
    instructions.push(await program.methods.createProfile(profileName).accounts({
      profile: profilePda(tutor), tutor, systemProgram: SystemProgram.programId,
    }).instruction());
  }
  instructions.push(createAssociatedTokenAccountIdempotentInstruction(tutor, ata(PAYMENT_MINT, tutor), tutor, PAYMENT_MINT));
  if (memo) {
    instructions.push(new TransactionInstruction({
      keys: [{ pubkey: tutor, isSigner: true, isWritable: false }],
      programId: new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
      data: Buffer.from(memo, "utf8"),
    }));
  }
  const offerBuilder = program.methods
    .createOffer(offerId, topic, new BN(toUnits(price)), new BN(scheduledAt))
    .accounts({
      profile: profilePda(tutor),
      offer,
      vault: vaultPda(offer),
      mint: PAYMENT_MINT,
      tutor,
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    });
  if (description.trim()) {
    const document = await prepareDocument(tutor, 'service-description', { offer: offer.toBase58(), description: description.trim() });
    return writeDocument(program, document, [offer], { instructions: [...instructions, await offerBuilder.instruction()] });
  }
  return offerBuilder.preInstructions(instructions).rpc();
};

export const cancelOffer = (program, o) => {
  const tutor = program.provider.publicKey;
  return program.methods
    .cancelOffer()
    .accounts({ offer: o.address, vault: vaultPda(o.address), tutor, tokenProgram: TOKEN_PROGRAM_ID })
    .rpc();
};

export async function bookSession(program, o) {
  const student = program.provider.publicKey;
  const studentToken = ata(o.mint, student);
  const info = await program.provider.connection.getTokenAccountBalance(studentToken).catch(() => null);
  if (!info || Number(info.value.amount) < o.price) {
    throw new Error("Your wallet doesn't have enough of this token on devnet. Get some test tokens first.");
  }
  return program.methods
    .bookSession()
    .accounts({ offer: o.address, vault: vaultPda(o.address), studentToken, student, tokenProgram: TOKEN_PROGRAM_ID })
    .rpc();
}

export const markDelivered = (program, o) =>
  program.methods.markDelivered().accounts({ offer: o.address, tutor: program.provider.publicKey }).rpc();

const releaseAccounts = (program, o) => ({
  caller: program.provider.publicKey,
  offer: o.address,
  vault: vaultPda(o.address),
  tutor: o.tutor,
  tutorToken: ata(o.mint, o.tutor),
  profile: profilePda(o.tutor),
  tokenProgram: TOKEN_PROGRAM_ID,
});
export const confirmComplete = (program, o) => program.methods.confirmComplete().accounts(releaseAccounts(program, o)).rpc();
export const claimAfterTimeout = (program, o) => program.methods.claimAfterTimeout().accounts(releaseAccounts(program, o)).rpc();

export const refund = (program, o) =>
  program.methods
    .refund()
    .accounts({
      caller: program.provider.publicKey,
      offer: o.address,
      vault: vaultPda(o.address),
      tutor: o.tutor,
      studentToken: ata(o.mint, o.student),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .rpc();

export const leaveRating = (program, o, rating) =>
  program.methods
    .leaveRating(rating)
    .accounts({ offer: o.address, profile: profilePda(o.tutor), student: program.provider.publicKey })
    .rpc();
