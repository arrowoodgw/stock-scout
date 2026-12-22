import { randomUUID } from 'crypto';
import { cookies, headers } from 'next/headers';

const COOKIE = 'portfolio_owner';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * Identifies whose portfolio this is, without accounts or personal data.
 * The random ID is the only key to the portfolio, so scripts cannot read it.
 * Call from route handlers only: it may set the cookie.
 */
export function getPortfolioOwner(): string {
  const existing = cookies().get(COOKIE)?.value;
  const owner = existing && UUID.test(existing) ? existing : randomUUID();
  cookies().set(COOKIE, owner, {
    httpOnly: true,
    sameSite: 'lax',
    secure: headers().get('x-forwarded-proto') === 'https',
    path: '/',
    maxAge: 60 * 60 * 24 * 365
  });
  return owner;
}
