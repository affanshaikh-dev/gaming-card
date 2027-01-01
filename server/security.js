import { randomBytes, randomInt, scryptSync, timingSafeEqual, createHash, randomUUID } from 'node:crypto';

export const uid = () => randomUUID();
export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O/1/I
export const randomCode = (n) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

// Pre-computed dummy hash for constant-time login failure when email does not exist.
const DUMMY_HASH = hashPassword(randomBytes(24).toString('hex'));

export function hashPassword(pw) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(pw, salt, 64).toString('hex')}`;
}

export function checkPassword(pw, stored) {
  if (typeof pw !== 'string' || pw.length > 128) return false;
  const target = typeof stored === 'string' && stored.includes(':') ? stored : DUMMY_HASH;
  const [salt, hash] = target.split(':');
  if (!salt || !hash || !/^[0-9a-f]{32}$/i.test(salt) || !/^[0-9a-f]{128}$/i.test(hash)) return false;
  const derived = scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  const expected = Buffer.from(hash, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected) && target === stored;
}

export function dummyCheck(pw) {
  if (typeof pw !== 'string' || pw.length > 128) return;
  checkPassword(pw, DUMMY_HASH);
}

// Counts failures only, so many players on one café IP are not blocked by successes.
// Bounded in size so rotating keys cannot exhaust memory.
export function limiter(max, windowMs, now, maxKeys = 2000) {
  const hits = new Map();
  const prune = () => {
    const t = now();
    for (const [k, arr] of hits) {
      const kept = arr.filter((ts) => t - ts < windowMs);
      if (kept.length) hits.set(k, kept);
      else hits.delete(k);
    }
    while (hits.size > maxKeys) hits.delete(hits.keys().next().value);
  };
  const live = (k) => (hits.get(k) ?? []).filter((t) => now() - t < windowMs);
  return {
    blocked: (k) => live(k).length >= max,
    fail: (k) => {
      if (hits.size > 500) prune();
      const next = [...live(k), now()];
      hits.delete(k);
      hits.set(k, next);
      if (hits.size > maxKeys) hits.delete(hits.keys().next().value);
    },
    clear: (k) => hits.delete(k),
  };
}
