/**
 * Shared-secret checks for machine-to-machine endpoints (cron jobs, revalidation hooks).
 */

import { createHash, timingSafeEqual } from 'crypto';

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/**
 * Constant-time comparison of a provided secret against the configured one.
 * Fails closed when either side is missing or empty.
 */
export function secretsMatch(provided: unknown, expected: string | undefined): boolean {
  if (typeof provided !== 'string' || !provided || !expected) return false;
  return timingSafeEqual(digest(provided), digest(expected));
}

/**
 * Whether a request carries `Authorization: Bearer <CRON_SECRET>` (the header Vercel Cron sends).
 */
export function isAuthorizedCronRequest(
  request: Pick<Request, 'headers'>,
  cronSecret: string | undefined = process.env.CRON_SECRET
): boolean {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  return secretsMatch(token, cronSecret);
}
