// Password hashing and session tokens. Passwords are stored only as scrypt hashes, and session tokens only as SHA-256 digests,
// so a copy of the database cannot be used to sign in.
import crypto from 'node:crypto';

const COST = { N: 16384, r: 8, p: 1 };
const KEY_BYTES = 64;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password), salt, KEY_BYTES, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[4], 'base64');
  const want = Buffer.from(parts[5], 'base64');
  const got = crypto.scryptSync(String(password), salt, want.length, {
    N: Number(parts[1]),
    r: Number(parts[2]),
    p: Number(parts[3]),
  });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export const newSessionToken = () => crypto.randomBytes(32).toString('base64url');
export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('base64url');
