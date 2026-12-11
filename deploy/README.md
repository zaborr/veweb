# Production

Everything runs with Docker Compose from this folder. Run every `docker
compose` command **from `deploy/`**: Compose reads `compose.yml` and `.env`
there.

| Service  | What it does                                                         |
| -------- | -------------------------------------------------------------------- |
| `db`     | Postgres 18. Not reachable from outside Docker.                      |
| `api`    | Applies pending migrations, then serves the API.                     |
| `worker` | Emails, on-chain payment checks, reminders, clean-up.                |
| `web`    | The server's only Caddy: ports 80 and 443, HTTPS, the site, `/api/*` |

Uploaded images and reports live in the `uploads` volume, the database in
`pgdata`.

## First start

```sh
cd deploy
cp .env.example .env
chmod 600 .env
# Root administrator lines for .env:
docker compose run --rm --no-deps api node_modules/.bin/tsx apps/api/src/cli/rootAdmin.ts
docker compose up -d --build
```

Fill every empty value in `.env` except `BOT_DATABASE_URL` and the `GBBOT_*`
lines, which are only for the bot. `SITE_ADDRESS` is the domain alone
(`shop.example.org`) and `PUBLIC_URL` the same with `https://`. The domain
must point at the server before starting, so Caddy can get the certificate.

Keep a copy of `DATA_ENCRYPTION_KEY` somewhere safe: addresses and 2FA secrets
cannot be read without it, not even from a backup.

For email, the domain needs the records Brevo asks for (SPF, DKIM, DMARC).

## While the bot still runs on this server

One Caddy for both: veweb's serves the bot's domains too, with the bot's own
rules (`gbbot.caddy`), and the bot's Caddy stays off. gbbot's repository is
not changed: one file in the bot's folder, outside its repository, does it.

```sh
docker network create edge

# In the bot's folder: switch its Caddy off and join the shared network.
cd /path/to/gbbot
cp /path/to/veweb/deploy/bot-override.yml docker-compose.override.yml
docker compose stop caddy && docker compose rm -f caddy
docker compose up -d

# In veweb's deploy/: in .env, uncomment COMPOSE_FILE and set GBBOT_DOMAIN
# (and GBBOT_EXTRA_DOMAINS, GBBOT_CUSTOMER_DOMAINS) as in the bot's .env.
cd /path/to/veweb/deploy
docker compose up -d
```

The bot is unreachable from stopping its Caddy until veweb's starts: a few
seconds.

**When the bot is removed**: comment `COMPOSE_FILE` out again, empty the
`GBBOT_*` lines and `BOT_DATABASE_URL`, and `docker compose up -d
--remove-orphans`.

## Also on Tor (optional)

The web can also be an onion service, for people who use Tor Browser. The
same site, at an address like `http://abc…xyz.onion`:

```sh
cd /path/to/veweb/deploy
# In .env: COMPOSE_FILE=compose.yml:compose.tor.yml
#          (compose.yml:compose.gbbot.yml:compose.tor.yml while the bot runs)
docker compose up -d --build
sudo cat tor/veweb/hostname          # the address, after a few seconds
# In .env: ONION_URL=http://<that address>   then:
docker compose up -d
```

Without `ONION_URL` the pages open but every form is refused (the API only
accepts requests from its own addresses). The onion keys live in
`deploy/tor/`: they go in the encrypted B2 copy, so the address survives a new
server. Visitors through Tor all arrive from the same address, so the limit
on sign-in attempts is shared among them.

## The bot's data

The worker can refuse transaction hashes the bot already accepted, and the
copy below reads the bot. Both use a read-only user in the bot's database:

```sh
cd /path/to/gbbot
docker compose exec -T postgres psql -U gb -d gb <<'SQL'
create role veweb_ro login password '…';
grant connect on database gb to veweb_ro;
grant usage on schema public to veweb_ro;
grant select on all tables in schema public to veweb_ro;
SQL
```

and in veweb's `.env`:
`BOT_DATABASE_URL=postgres://veweb_ro:…@gbbot-postgres:5432/gb`.

### Copying it (once)

Into an empty veweb, before anyone uses it. It runs in the `worker`
container, the one on the network shared with the bot. First see what would
be copied, then copy:

```sh
docker compose run --rm worker node_modules/.bin/tsx tools/migrate-bot/src/index.ts
docker compose run --rm worker node_modules/.bin/tsx tools/migrate-bot/src/index.ts --write
```

What is copied: every bot user as an account waiting to be claimed (web
accounts keep their username and password; platform web accounts become
superadmins), GBs with their teams, VIP and blocked lists, catalogue with
images, shipping zones, payment methods, orders (without addresses) with
their payments, every transaction id already used, testings with their
entries and kept reports, accepted terms, the banner and the retention days.
It prints what it could not copy.

### Copying one GB later

When veweb is already in use and the bot still has a GB running, copy only
that GB with its address in the bot (the error lists them if it is wrong).
Accounts already in veweb are reused. If the GB came in the first copy,
`--replace` puts the bot's current state in its place; it refuses if anyone
already ordered in it on the web.

```sh
docker compose run --rm worker node_modules/.bin/tsx tools/migrate-bot/src/index.ts --gb <address>
docker compose run --rm worker node_modules/.bin/tsx tools/migrate-bot/src/index.ts --gb <address> --replace --write
```

To start again from nothing (for example after a trial copy), `docker compose
down -v` deletes veweb's database and uploads; the bot is not touched.

## Looking after the server from the web

Administración → **Servidor** (superadmins) shows the emails sent today
against the daily limit (and what Brevo says is left), the disk, memory, load,
veweb's parts and version, pending system updates, whether a restart is
needed and the last backup; with buttons to update veweb, update the system,
restart the server or the web, back up and free disk.

The web never runs anything on the server itself: it leaves a request in
`deploy/runtime/` and two scripts run by systemd do only the actions in
`deploy/host/task.sh`. Install them once, as root:

```sh
sudo /path/to/veweb/deploy/host/install.sh
```

## Backups and updates

```sh
crontab -e   # 30 4 * * * /path/to/veweb/deploy/backup.sh
/path/to/veweb/deploy/update.sh
```

`backup.sh` writes the database and the uploads to `backups/` and keeps 14
days, plus the encrypted copy in B2 when set up (below). `update.sh` makes a
backup, pulls `main`, rebuilds and restarts.

### Encrypted copy in Backblaze B2

Every backup (nightly, before each update and from the Servidor page) can
also go off the server, encrypted on the server with your **age** public key:
the database, the uploaded files, `deploy/.env` and, with Tor, the onion
keys. Without your private key nobody can open it: not Backblaze, not whoever
gets into the server. If the upload fails the local copy is still there, and
the Servidor page shows the failure in red.

1. **Your key**, on your computer (not on the server):
   `age-keygen -o veweb-backup-key.txt`. It prints the public key (`age1…`).
   Keep the file in two safe places (a password manager and a USB stick).
   **Without it no copy can be opened.**
2. **B2**: create a private bucket, with a lifecycle rule that deletes files
   after 30 days, and an application key for that bucket only (_Read and
   Write_).
3. **On the server**:
   ```sh
   apt install rclone age
   sudo /path/to/veweb/deploy/offsite/install.sh
   ```
   It asks for the key, the bucket and your public key, and makes a test
   copy.
4. **Restoring from B2**: download `veweb-YYYYMMDD-HHMM.tar.age` and, where
   your private key is:
   ```sh
   age -d -i veweb-backup-key.txt veweb-YYYYMMDD-HHMM.tar.age | tar -xf -
   ```
   It gives `backups/…sql.gz`, `backups/uploads-….tar.gz`, `deploy/.env` and,
   if there was one, `deploy/tor/`.

### Restoring

Restore a database backup into an empty `db`:

```sh
gunzip -c ../backups/veweb-YYYYMMDD-HHMM.sql.gz | docker compose exec -T db psql -U veweb -d veweb
```

and the uploaded files:

```sh
docker compose exec -T api tar -C /data -xz <../backups/uploads-YYYYMMDD-HHMM.tar.gz
```
