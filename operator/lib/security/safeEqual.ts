import crypto from 'crypto';

/** Constant-time string comparison for secrets. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Checks an `Authorization: Bearer <secret>` header without leaking timing. */
export function bearerMatches(header: string | null, secret: string): boolean {
  if (!header || !header.startsWith('Bearer ')) return false;
  return safeEqual(header.slice(7).trim(), secret);
}
