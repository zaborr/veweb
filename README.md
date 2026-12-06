# veweb

Group buys (GB) on the web: customers sign up with email and password, buy from
the GBs they have access to and pay in stablecoins, checked on-chain. GB admins
manage their catalogue, orders, payments, shipping and lab testings from the
same site.

## Layout

```
apps/
  api/      HTTP API (Hono)
  web/      customer and admin site (React + Vite)
  worker/   background jobs (payments, email, clean-up)
packages/
  domain/   business rules (pricing, order states, payment hashes)
tools/      one-off scripts
deploy/     Docker Compose and server configuration
```

## Development

Requires Node.js 24 and Docker.

```sh
npm install
npm run lint
npm run typecheck
npm test
```
