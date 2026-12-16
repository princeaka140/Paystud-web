import { profileDirectory, prepareDocument, readDocuments, writeDocument } from './chainDocuments.js';

export async function updateTutorName(program, name) {
  const value = name.trim();
  if (!value || new TextEncoder().encode(value).length > 32) throw Error('Enter a tutor name within 32 UTF-8 bytes.');
  const document = await prepareDocument(program.provider.publicKey, 'tutor-name', { name: value, updated: Date.now() });
  return writeDocument(program, document, [profileDirectory]);
}

export async function readTutorNames(connection) {
  const records = await readDocuments(connection, profileDirectory, 'tutor-name');
  records.sort((a, b) => a.slot - b.slot || a.signature.localeCompare(b.signature));
  const names = {};
  for (const record of records) {
    const name = record.value?.name;
    if (typeof name === 'string' && name.trim() && new TextEncoder().encode(name).length <= 32) names[record.actor] = name.trim();
  }
  return names;
}

export async function readServiceDescription(connection, offer) {
  const records = await readDocuments(connection, offer.address, 'service-description');
  const record = records.find(item => item.actor === offer.tutor.toBase58() && item.value?.offer === offer.address.toBase58());
  return typeof record?.value.description === 'string' ? record.value.description : '';
}