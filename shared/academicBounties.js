import { isBookOffer } from './bookLoop.js';

export const ACHIEVEMENTS = {
  taught_100: { label: 'Teach 100 students', requirement: 'Complete PayStud sessions with at least 100 different students.' },
  first_class: { label: 'First class honours', requirement: 'Graduate with first class honours and provide an academic record the sponsor can verify.' },
  custom: { label: 'Another academic achievement', requirement: '' },
};

export function rewardMicros(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(text)) throw Error('Enter a positive reward with up to six decimal places.');
  const [whole, fraction = ''] = text.split('.');
  const amount = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'));
  if (amount < 1n || amount > 1000000000000n) throw Error('The reward must be between 0.000001 and 1,000,000 tokens.');
  return Number(amount);
}

export function completedLearners(offers, tutorWallet) {
  return new Set(offers.filter(offer => !isBookOffer(offer) && offer.status === 'completed' && String(offer.tutor) === tutorWallet &&
    String(offer.student) !== tutorWallet && String(offer.student) !== '11111111111111111111111111111111')
    .map(offer => String(offer.student))).size;
}
