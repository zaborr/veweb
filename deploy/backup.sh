#!/bin/sh
# Daily backup: the database and the uploaded files. Keeps the last 14 days in
# backups/ (only root can read them: they hold the database) and, once
# deploy/offsite/install.sh has been run, an encrypted copy in Backblaze B2.
# Example cron (crontab -e):  30 4 * * * /path/to/veweb/deploy/backup.sh
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p backups
chmod 700 backups
stamp=$(date +%Y%m%d-%H%M)
# From deploy/: Compose reads compose.yml, .env and compose.override.yml there.
compose() { (cd deploy && docker compose "$@"); }

compose exec -T db pg_dump -U veweb -d veweb --no-owner | gzip >"backups/veweb-$stamp.sql.gz"
compose exec -T api tar -C /data -cz uploads >"backups/uploads-$stamp.tar.gz"

find backups -name 'veweb-*.sql.gz' -mtime +14 -delete
find backups -name 'uploads-*.tar.gz' -mtime +14 -delete
echo "Backup written: backups/veweb-$stamp.sql.gz, backups/uploads-$stamp.tar.gz"

# The local copy is good even if the off-site one fails (the Servidor page says so).
if [ -f deploy/offsite/config ]; then
  sh deploy/offsite/upload.sh "$stamp" || true
fi
