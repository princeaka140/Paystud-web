import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { STUDY_NETWORK } from '../shared/studyPayment.js';
import { BOOK_TOPIC_PREFIX } from '../shared/bookLoop.js';

const program = new PublicKey('DsfJSf1GFf1v2M2oxYYFRcLtNoKTFkRcnhT8vwtQPa1v');
const discriminator = Buffer.from([215, 88, 60, 71, 170, 162, 73, 229]);

export async function verifyCompletedLearners(connection, tutorWallet) {
  const tutor = new PublicKey(tutorWallet);
  const accounts = await connection.getProgramAccounts(program, { commitment: 'finalized', filters: [
    { memcmp: { offset: 0, bytes: bs58.encode(discriminator) } }, { memcmp: { offset: 8, bytes: tutorWallet } },
  ] });
  const students = new Set();
  for (const { account } of accounts) {
    const data = Buffer.from(account.data);
    if (!account.owner.equals(program) || data.length < 144 || !data.subarray(0, 8).equals(discriminator) ||
        !data.subarray(8, 40).equals(tutor.toBuffer())) continue;
    const statusOffset = 140 + data.readUInt32LE(112);
    if (data.subarray(116, 116 + data.readUInt32LE(112)).toString('utf8').startsWith(BOOK_TOPIC_PREFIX)) continue;
    if (statusOffset + 3 >= data.length || data[statusOffset] !== 3) continue;
    const student = new PublicKey(data.subarray(40, 72));
    if (!student.equals(tutor) && !student.equals(PublicKey.default)) students.add(student.toBase58());
  }
  return students.size;
}

export function bountyPaymentOrder(bounty, claim) {
  return { id: bounty.id, wallet: bounty.sponsor_wallet, treasury: claim.claimant_wallet, status: 'submitted',
    signature: claim.signature, signed_payment: claim.signed_payment, blockhash: claim.blockhash,
    quote: { network: STUDY_NETWORK, amountMicros: Number(bounty.amount_micros), mint: bounty.mint,
      decimals: bounty.decimals, symbol: bounty.symbol, requestHash: claim.id, createRecipientAccount: true } };
}
