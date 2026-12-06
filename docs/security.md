# Security

How veweb protects accounts, money and personal data, and what the review
before going live checked.

## Accounts and sessions

- Passwords: Argon2id (19 MiB, 2 passes). Bot passwords (scrypt) are accepted
  once and rehashed at that sign-in. Weak and common passwords are refused.
- Sign-in: email or old bot username. Repeated failures lock the account for a
  while; every `/auth` write is limited per visitor address.
- Sessions: a random token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie
  named `__Host-veweb` in production; only its SHA-256 is stored. Resetting the
  password ends every session (`session_version`).
- Administrators (superadmins and GB admins) need an authenticator code; the
  admin pages need a session confirmed with it in the last 12 hours. Codes are
  RFC 6238 and each one works only once. Recovery codes are stored hashed.
- The root administrator lives in the environment, signs in always, is hidden
  from every list and no other superadmin can remove it.
- Registration is open or by invitation. Invitation links are random
  (144 bits), stored hashed, shown once, expire and can be revoked; a group
  link's uses are counted inside the sign-up transaction.

## Requests

- CSRF: every write needs the `x-veweb: 1` header and, when the browser sends
  one, our own `Origin` (the domain, or the onion address when Tor is on).
- Every body is validated with zod; JSON bodies over 256 KB are refused before
  reading; uploads have their own limits (images 5 MB, reports 20 MB) and are
  checked by their first bytes, not by their name.
- Authorisation is checked on the server for every route: customers reach only
  their own orders, addresses and carts and only the GBs their lists allow;
  GB admins reach only their GBs (`managedGb`); superadmin routes check the
  flag on the current account row.
- Headers: the site's Caddy sets CSP (`script-src 'self'`), HSTS,
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: same-origin`,
  `noindex`; the API answers with `default-src 'none'`. React escapes all
  text; nothing is inserted as HTML. Message links open only our own pages.

## Money

- Transaction ids are normalised per chain (EVM lowercased, Solana as typed)
  and reserved in `used_tx_hashes` in the same transaction that records the
  payment, so a hash with a changed letter case cannot be reused.
- The worker checks transfers on-chain (recipient, token, amount); nothing is
  marked paid without an administrator.
- While the bot runs, hashes it accepted are refused too (read-only access).

## Personal data

- Addresses and phone numbers, and 2FA secrets, are encrypted with AES-256-GCM
  (`DATA_ENCRYPTION_KEY`). Addresses of shipped orders are erased after the
  retention days.
- Emails never carry data: only "you have news, open the site", or a link to
  confirm an email or reset a password. Details live in the site's inbox.
- Postgres is not published; backups are kept 14 days, readable only by root.

## Review before going live (December 2026)

Checked: route-by-route authorisation of the API (customer, GB admin and
superadmin routes), CSRF, session handling, rate limits, invitation and claim
flows, upload validation, payment hash reuse, headers, client address
handling behind Caddy, secrets in the repository and the Docker setup.

Changed as a result: a size limit for JSON bodies in the API and for every
request in Caddy, message links limited to our own pages, and weekly
Dependabot updates.

Accepted, on purpose:

- Sign-up says when an email already has an account. It only happens after the
  invitation is checked, and it saves confused customers a dead end.
- Product images are served to any signed-in person who has their link. Their
  ids are random and they are not personal data.
- Backups are not encrypted at rest; they hold encrypted addresses and live
  on the same server with root-only access. Copy them off the server
  encrypted if they leave it.
