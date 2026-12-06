# Production

Everything runs with Docker Compose from `deploy/compose.yml`:

| Service  | What it does                                           |
| -------- | ------------------------------------------------------ |
| `db`     | Postgres 18. Not reachable from outside Docker.        |
| `api`    | Applies pending migrations, then serves the API.       |
| `worker` | Emails, on-chain payment checks, reminders, clean-up.  |
| `web`    | Caddy with the built site; passes `/api/*` to the API. |

Uploaded images and reports live in the `uploads` volume, the database in
`pgdata`.

## First start

```sh
cp deploy/.env.example deploy/.env
chmod 600 deploy/.env
# Root administrator lines for deploy/.env:
docker compose -f deploy/compose.yml run --rm --no-deps api node_modules/.bin/tsx apps/api/src/cli/rootAdmin.ts
docker network create edge
docker compose -f deploy/compose.yml up -d --build
```

Fill every empty value in `deploy/.env` except `SITE_ADDRESS` and
`BOT_DATABASE_URL`, which are optional. Keep a copy of `DATA_ENCRYPTION_KEY`
somewhere safe: addresses and 2FA secrets cannot be read without it, not even
from a backup.

## The domain

**Behind another Caddy** (the default). The site answers on the Docker network
`edge` as `veweb-web:80`. The Caddy that holds the domain joins `edge` and adds:

```caddyfile
shop.example.org {
	reverse_proxy veweb-web:80
}
```

**Behind the bot's Caddy, without changing gbbot.** While the bot still runs
on the same server, its Caddy holds ports 80 and 443 and answers both
domains. Two files on the server, outside gbbot's repository, do it:

```sh
cd /path/to/gbbot
cp deploy/Caddyfile deploy/Caddyfile.server
cat /path/to/veweb/deploy/behind-gbbot/veweb.caddy >> deploy/Caddyfile.server   # then set the domain
cp /path/to/veweb/deploy/behind-gbbot/docker-compose.override.yml .
docker compose up -d caddy postgres
```

Git ignores neither file for gbbot, but nothing there commits or pulls any
more. When the bot is removed, switch veweb to "On its own".

**On its own.** Set `SITE_ADDRESS` to the domain and add the standalone file,
which publishes ports 80 and 443; Caddy gets the certificate itself:

```sh
docker compose -f deploy/compose.yml -f deploy/compose.standalone.yml up -d --build
```

To keep using it on every update, copy it to `deploy/compose.override.yml`
(ignored by git); `update.sh` picks it up.

Either way `PUBLIC_URL` must be `https://` plus the domain, and the domain
needs the email records Brevo asks for (SPF, DKIM, DMARC) so mail is delivered.

## The bot's payment hashes

While the bot still runs, the worker refuses transaction hashes the bot already
accepted. Give it a read-only user in the bot's database:

```sql
create role veweb_ro login password '…';
grant connect on database gb to veweb_ro;
grant usage on schema public to veweb_ro;
grant select on orders to veweb_ro;
```

The bot's Postgres answers on `edge` as `gbbot-postgres`, so:
`BOT_DATABASE_URL=postgres://veweb_ro:…@gbbot-postgres:5432/gb`.

## Copying the bot's data (once)

Into an empty veweb, before anyone uses it. The bot's database is only read.
First see what would be copied, then copy:

```sh
docker compose -f deploy/compose.yml run --rm api node_modules/.bin/tsx tools/migrate-bot/src/index.ts
docker compose -f deploy/compose.yml run --rm api node_modules/.bin/tsx tools/migrate-bot/src/index.ts --write
```

It needs `BOT_DATABASE_URL` with read access to every table of the bot (for
the copy, grant `select on all tables in schema public` to the read-only user,
and take it back afterwards to leave only `orders`).

What is copied: every bot user as an account waiting to be claimed (web
accounts keep their username and password; platform web accounts become
superadmins), GBs with their teams, VIP and blocked lists, catalogue with
images, shipping zones, payment methods, orders (without addresses) with
their payments, every transaction id already used, testings with their
entries and kept reports, accepted terms, the banner and the retention days.
It prints what it could not copy.

## Backups and updates

```sh
crontab -e   # 30 4 * * * /path/to/veweb/deploy/backup.sh
./deploy/update.sh
```

`backup.sh` writes the database and the uploads to `backups/` and keeps 14
days. `update.sh` makes a backup, pulls `main`, rebuilds and restarts.

Restore a database backup into an empty `db`:

```sh
gunzip -c backups/veweb-YYYYMMDD-HHMM.sql.gz | docker compose -f deploy/compose.yml exec -T db psql -U veweb -d veweb
```
