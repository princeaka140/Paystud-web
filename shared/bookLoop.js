export const BOOK_TOPIC_PREFIX = 'BookLoop:';
export const BOOK_MEMO_PREFIX = 'paystud:book:v1:';
export const MIN_BOOK_PRICE = 0.05;
export const MIN_BOOK_PRICE_UNITS = 50000;

const encoder = new TextEncoder();

export const isBookOffer = offer => typeof offer?.topic === 'string' && offer.topic.startsWith(BOOK_TOPIC_PREFIX);

export function bookListing(draft) {
  const details = Object.fromEntries(['title', 'author', 'subject', 'condition', 'campus', 'notes'].map(field => [field, String(draft[field] || '').trim()]));
  if (!details.title || !details.campus) throw Error('Add a book title and pickup area.');
  const topic = BOOK_TOPIC_PREFIX + details.title;
  if (encoder.encode(topic).length > 64) throw Error('Shorten the book title to fit within 55 bytes.');
  if (!['Like new', 'Good', 'Well used'].includes(details.condition)) throw Error('Choose a book condition.');
  const amount = draft.minimum ? String(MIN_BOOK_PRICE) : String(draft.price).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(amount)) throw Error('Enter a price with up to six decimal places.');
  const priceUnits = Math.round(Number(amount) * 1000000);
  if (!Number.isSafeInteger(priceUnits) || priceUnits < MIN_BOOK_PRICE_UNITS) throw Error('The minimum contribution is 0.05 USDC.');
  const scheduledAt = Math.floor(new Date(draft.when).getTime() / 1000);
  if (!Number.isSafeInteger(scheduledAt) || scheduledAt <= Math.floor(Date.now() / 1000) + 300) {
    throw Error('Choose a pickup time at least five minutes from now.');
  }
  const memo = BOOK_MEMO_PREFIX + JSON.stringify(details);
  if (encoder.encode(memo).length > 480) throw Error('Shorten the listing details to fit in one on-chain transaction.');
  return { topic, price: priceUnits / 1000000, scheduledAt, memo };
}

export function parseBookMemo(memo, offer) {
  if (typeof memo !== 'string' || !memo.startsWith(BOOK_MEMO_PREFIX)) return null;
  try {
    const details = JSON.parse(memo.slice(BOOK_MEMO_PREFIX.length));
    if (BOOK_TOPIC_PREFIX + details.title !== offer.topic) return null;
    if (!['title', 'author', 'subject', 'condition', 'campus', 'notes'].every(field => typeof details[field] === 'string')) return null;
    return details;
  } catch {
    return null;
  }
}
