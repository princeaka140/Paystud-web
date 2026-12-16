export const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };
const starts = (bytes, signature) => signature.every((byte, index) => bytes[index] === byte);
const textAt = (bytes, offset, text) => text.split('').every((character, index) => bytes[offset + index] === character.charCodeAt(0));

function detectedType(bytes) {
  if (starts(bytes, [137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
  if (starts(bytes, [255, 216, 255])) return 'image/jpeg';
  if (textAt(bytes, 0, 'GIF87a') || textAt(bytes, 0, 'GIF89a')) return 'image/gif';
  if (textAt(bytes, 0, 'RIFF') && textAt(bytes, 8, 'WEBP')) return 'image/webp';
  if (textAt(bytes, 4, 'ftyp') && ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V ', 'MSNV', 'dash'].some(brand => textAt(bytes, 8, brand))) return 'video/mp4';
  if (starts(bytes, [26, 69, 223, 163]) && new TextDecoder().decode(bytes.slice(0, 256)).includes('webm')) return 'video/webm';
  return '';
}

export function validateMedia(media, imagesOnly = false) {
  if (!media || typeof media.name !== 'string' || media.name.length > 160 || typeof media.base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(media.base64) || media.base64.length % 4 !== 0 || media.base64.length > Math.ceil(MAX_MEDIA_BYTES / 3) * 4) throw Error('Invalid image or video attachment.');
  const extension = media.name.toLowerCase().split('.').pop();
  if (!TYPES[extension] || TYPES[extension] !== media.type) throw Error('Only PNG, JPEG, GIF, WebP, MP4, and WebM files are supported. Archives, documents, scripts, and executables are rejected.');
  const bytes = Uint8Array.from(atob(media.base64), character => character.charCodeAt(0));
  if (!bytes.length || bytes.length > MAX_MEDIA_BYTES || detectedType(bytes) !== media.type || (imagesOnly && !media.type.startsWith('image/'))) throw Error('The file content does not match a supported image or video format.');
  return { name: media.name, type: media.type, base64: media.base64, size: bytes.length };
}

export async function encodeMedia(file, imagesOnly = false) {
  if (!file || !file.size || file.size > MAX_MEDIA_BYTES) throw Error('Choose a file up to 2 MB. Larger files require too many on-chain transactions.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.slice(offset, offset + 8192));
  return validateMedia({ name: file.name, type: file.type, base64: btoa(binary) }, imagesOnly);
}

export function mediaUrl(media, imagesOnly = false) {
  const validated = validateMedia(media, imagesOnly);
  return `data:${validated.type};base64,${validated.base64}`;
}