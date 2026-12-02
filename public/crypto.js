/**
 * Splitter — the one module that turns a group code into a key.
 *
 * A group code is Crockford base32 characters and it is the secret: it is stretched with
 * PBKDF2-SHA256 into an AES-256-GCM key, and only a hash of the code ever reaches the server.
 * New groups carry 20 characters; codes already in the wild carry 16 and must keep opening.
 * Every derivation is domain-separated with an `sp1:` label, so a hash of the code, a key salt
 * and a member id can never be confused with one another.
 *
 * Plain ES module, no build step, no import: WebCrypto is `globalThis.crypto` in a browser and
 * under `node --test`, and this file uses nothing else.
 */

export const DOMAIN_PREFIX = 'sp1:';

/* Every hash input starts with one of these, and no label prefixes another. */
export const LABELS = Object.freeze({
  group: `${DOMAIN_PREFIX}group:`,
  key: `${DOMAIN_PREFIX}key:`,
  member: `${DOMAIN_PREFIX}member:`
});

/* Crockford base32: no I, L, O or U, so a code read off a screen cannot be mistyped. */
export const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/* New groups. 20 symbols over 32 carry 100 bits; 16 symbols, the legacy length, carry 80. */
export const CODE_LENGTH = 20;
export const LEGACY_CODE_LENGTH = 16;
export const SUPPORTED_CODE_LENGTHS = Object.freeze([LEGACY_CODE_LENGTH, CODE_LENGTH]);
export const CODE_GROUP = 4;
/*
 * Post-quantum rationale
 *
 * AES-256-GCM stays: a 256-bit key is understood to keep roughly 128-bit security against a
 * quantum search, so the cipher is not the limiting factor. The group code is: it is the shared
 * secret, and whoever holds the server's group-id hash can only try codes offline, one PBKDF2
 * derivation per guess. New groups therefore move from 80 bits (16 symbols) to 100 bits
 * (20 symbols) and from 210,000 to 600,000 PBKDF2-SHA256 iterations. That is the new floor and a
 * deliberate margin for the next several decades.
 *
 * There is no ML-KEM or other KEM here on purpose: every member already shares the group code, so
 * this is symmetric key stretching, not a public-key exchange. A KEM would add wire format,
 * storage and rotation surface without removing the code as the secret.
 *
 * The old length keeps its old cost. A code is never re-stretched under a different count, because
 * that would derive a different key and make an existing group unreadable.
 */
export const PBKDF2_ITERATIONS = 600_000;
export const LEGACY_PBKDF2_ITERATIONS = 210_000;
export const KEY_BITS = 256;
export const IV_BYTES = 12;
export const ID_BYTES = 16;
export const ID_LENGTH = 22; /* 16 bytes, base64url, unpadded */
/**
 * The block a sealed value is measured in. Every record is padded to a whole number of these before
 * it is encrypted, so the length of a frame says which bucket a record fell in and nothing about
 * how big the record itself is.
 */
export const BUCKET_BYTES = 256;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text, what) {
  if (typeof text !== 'string' || text === '' || !/^[A-Za-z0-9_-]+$/.test(text)) {
    throw new Error(`splitter: ${what} is not base64url`);
  }
  const padding = (4 - (text.length % 4)) % 4;
  let binary;
  try {
    if (padding === 3) throw new Error('impossible length');
    binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padding));
  } catch {
    throw new Error(`splitter: ${what} is not base64url`);
  }
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

function toHex(bytes) {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

/** A fresh 20-character code, uniform over the 32 symbols. */
export function generateCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  let code = '';
  /* 32 divides 256, so five bits of a byte are uniform — no rejection sampling needed. */
  for (const byte of bytes) code += ALPHABET[byte & 31];
  return code;
}

/**
 * Fold what a person typed into the canonical form, or refuse it.
 *
 * Case, spaces and dashes carry no meaning; I and L read as 1, O as 0 and U as V, which is the
 * Crockford reading. Both the legacy 16-character length and the new 20-character length are
 * accepted; any other length, or a character outside the alphabet, throws instead of silently
 * deriving a key for a group that is not the one the person meant.
 */
export function normalizeCode(input) {
  if (typeof input !== 'string') throw new Error('splitter: a group code must be a string');

  const stripped = input.replace(/[\s-]+/g, '');
  const upper = stripped.toUpperCase();

  /* Uppercasing can change length ("ß" becomes "SS"), so a 15-character input could otherwise
     arrive as 16 characters and derive a key for a group the person never typed. The length is
     checked on the typed characters, before any fold can add one. */
  if (upper.length !== stripped.length) {
    throw new Error(
      `splitter: a group code is ${LEGACY_CODE_LENGTH} or ${CODE_LENGTH} characters; a character in the input changes length when upper-cased`
    );
  }

  const folded = upper
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
    .replace(/U/g, 'V');

  if (!SUPPORTED_CODE_LENGTHS.includes(folded.length)) {
    throw new Error(
      `splitter: a group code is ${LEGACY_CODE_LENGTH} or ${CODE_LENGTH} characters, got ${folded.length}`
    );
  }
  for (const character of folded) {
    if (!ALPHABET.includes(character)) {
      throw new Error(`splitter: "${character}" is not a group-code character`);
    }
  }
  return folded;
}

/** The canonical code in the blocks of four a person reads aloud (four legacy, five new). */
export function formatCode(input) {
  const code = normalizeCode(input);
  const groups = [];
  for (let at = 0; at < code.length; at += CODE_GROUP) {
    groups.push(code.slice(at, at + CODE_GROUP));
  }
  return groups.join('-');
}

/** 64 lowercase hex characters: the only thing about a code the server ever holds. */
export async function groupIdFromCode(input) {
  const code = normalizeCode(input);
  return toHex(await sha256(`${LABELS.group}${code}`));
}

/**
 * The KDF cost for a normalized code length, as a pure function so the choice can be pinned in a
 * test without deriving a key. 16 is the legacy length and keeps 210,000 iterations: an existing
 * group was sealed under that key and must never be re-derived under another count. 20 is the new
 * length and gets 600,000. Any other length throws instead of silently picking a cost.
 */
export function iterationsForLength(length) {
  switch (length) {
    case LEGACY_CODE_LENGTH:
      return LEGACY_PBKDF2_ITERATIONS;
    case CODE_LENGTH:
      return PBKDF2_ITERATIONS;
    default:
      throw new Error(
        `splitter: a group code is ${LEGACY_CODE_LENGTH} or ${CODE_LENGTH} characters, got ${length}`
      );
  }
}

/**
 * The group's AES-256-GCM key. Non-extractable: it exists to seal and open, never as bytes.
 * The salt is sha256(`sp1:key:` + the group id), so it is deterministic per group, names the
 * group the key belongs to and carries no secret the server does not already have.
 *
 * Nothing about the derivation changes with the length except the iteration count. For a
 * 16-character code that means the exact bytes every existing group already derives.
 */
export async function deriveGroupKey(input) {
  const code = normalizeCode(input);
  const salt = await sha256(`${LABELS.key}${await groupIdFromCode(code)}`);
  const material = await crypto.subtle.importKey('raw', encoder.encode(code), 'PBKDF2', false, [
    'deriveKey'
  ]);

  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: iterationsForLength(code.length), hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: KEY_BITS },
    false,
    ['encrypt', 'decrypt']
  );
}

/** A member's own secret, 22 base64url characters, unrelated to any group code. */
export function randomSecret() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(ID_BYTES)));
}

/**
 * The member id the server sees: a hash of the member's secret, never of the code, so two
 * members of one group cannot collide and one id says nothing about the group.
 */
export async function idFromSecret(secret) {
  if (typeof secret !== 'string' || secret === '') {
    throw new Error('splitter: a member secret must be a non-empty string');
  }
  const digest = await sha256(`${LABELS.member}${secret}`);
  return toBase64Url(digest.slice(0, ID_BYTES));
}

/* The shapes a stylesheet carries a rule for. Small on purpose: a shape is a border-radius, and a
   list longer than a person can tell apart would be a list of the same dot. */
const AVATAR_SHAPES = Object.freeze(['arch', 'circle', 'leaf', 'pill', 'squircle', 'square']);

/**
 * FNV-1a over the UTF-16 units of a string. 32 bits, no state, no dependency: the same text is the
 * same number in every browser and under `node --test`, which is what makes an avatar a function of
 * its inputs rather than a draw.
 */
function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) {
    hash ^= text.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * The avatar for one member: a shape, a fill and the ink drawn on it.
 *
 * The seed is the id *and* the name, so the same person keeps one avatar across reloads and two
 * people cannot be handed the same one by accident. Two hashes, not two slices of one, so the
 * shape does not walk in step with the colour. Nothing here is random and nothing is secret: an
 * avatar is drawn locally and never leaves the page.
 *
 * @returns {{shape: string, background: string, ink: string}}
 */
export function avatarFor(id, name = '') {
  const key = `${id ?? ''}\u0000${name ?? ''}`;
  const shape = AVATAR_SHAPES[fnv1a(`splitter:avatar:${key}`) % AVATAR_SHAPES.length];
  const hue = fnv1a(`splitter:avatar-hue:${key}`) % 360;
  return {
    shape,
    background: `hsl(${hue} 46% 38%)`,
    ink: `hsl(${hue} 90% 92%)`
  };
}

/**
 * The GCM parameters for one frame. The associated data is authenticated and never encrypted: it
 * is what the record *is* — its kind, its group id, its record id — so a blob lifted into another
 * record, or into another group that happens to share a key, fails to open even under the right key.
 */
function gcmParams(iv, associated) {
  const params = { name: 'AES-GCM', iv, tagLength: 128 };
  if (associated === undefined || associated === '') return params;
  if (typeof associated !== 'string') {
    throw new Error('splitter: associated data must be a string');
  }
  params.additionalData = encoder.encode(associated);
  return params;
}

/**
 * Copy `bytes` up to the smallest 256-byte bucket at or above its length, and fill the rest with
 * spaces.
 *
 * JSON treats trailing whitespace as insignificant, so a padded frame parses to the value that went
 * in and `open` needs no unpadding step of its own. A space (0x20) rather than a zero byte keeps the
 * buffer valid UTF-8 as it stands; the input is never written through.
 */
export function padToBucket(bytes) {
  const padded = new Uint8Array(Math.ceil(bytes.length / BUCKET_BYTES) * BUCKET_BYTES);
  padded.set(bytes);
  padded.fill(0x20, bytes.length);
  return padded;
}

/** Seal a JSON value under a group key, with a fresh 12-byte IV every time. */
export async function seal(key, value, associated) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const params = gcmParams(iv, associated);
  const ciphertext = await crypto.subtle.encrypt(
    params,
    key,
    padToBucket(encoder.encode(JSON.stringify(value)))
  );
  return { iv: toBase64Url(iv), ct: toBase64Url(new Uint8Array(ciphertext)) };
}

/**
 * Open a sealed value, or throw. The GCM tag is what decides: a flipped bit anywhere in the
 * ciphertext, the IV, the tag or the associated data is a refusal, never a partial read.
 */
export async function open(key, sealed, associated) {
  if (!sealed || typeof sealed.iv !== 'string' || typeof sealed.ct !== 'string') {
    throw new Error('splitter: a sealed value carries an iv and a ct');
  }

  const iv = fromBase64Url(sealed.iv, 'the iv');
  if (iv.length !== IV_BYTES) {
    throw new Error(`splitter: a sealed value carries a ${IV_BYTES}-byte iv`);
  }
  const ciphertext = fromBase64Url(sealed.ct, 'the ciphertext');
  const params = gcmParams(iv, associated);

  let plaintext;
  try {
    plaintext = await crypto.subtle.decrypt(params, key, ciphertext);
  } catch {
    throw new Error('splitter: this value was not sealed under this key');
  }

  let value;
  try {
    value = JSON.parse(decoder.decode(plaintext));
  } catch {
    throw new Error('splitter: a sealed value carries JSON');
  }

  /*
   * A frame is a record: a plain object, and nothing else. The GCM tag proves who sealed these
   * bytes, not what shape they are — any member of a group holds the group key, so any member can
   * seal any payload. `JSON.parse` gives `{"__proto__": …}` back as an own property, and the first
   * `Object.assign(target, opened)` would set the *target's* prototype instead of copying a field,
   * handing whoever sealed it a property on someone else's page. The shape is checked here, once,
   * so no caller has to remember to.
   */
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('splitter: a sealed value carries a record, not a scalar or an array');
  }
  if (hasPrototypeKey(value)) {
    throw new Error('splitter: a sealed value carries a __proto__ key');
  }
  return value;
}

/* A prototype key is refused at any depth: a record nests its own fields, and a merge that walks
   into one of them would hand the same trap a level lower. `Object.keys` reads own properties
   only, so an inherited `__proto__` is not what this is looking for. */
function hasPrototypeKey(value) {
  if (value === null || typeof value !== 'object') return false;
  if (Object.keys(value).includes('__proto__')) return true;
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    if (hasPrototypeKey(child)) return true;
  }
  return false;
}
