#!/bin/sh
# Encrypts one backup with your age public key and uploads it to Backblaze B2:
# the database dump, the uploaded files, deploy/.env and, if the web is also
# an onion service, its keys (same .onion address after a rebuild). Called by
# deploy/backup.sh; does nothing until deploy/offsite/install.sh has been run.
#   deploy/offsite/upload.sh 20261206-0430
set -u
cd "$(dirname "$0")/../.."
CONF=deploy/offsite/config
[ -f "$CONF" ] || exit 0
. "./$CONF"
STAMP=${1:?usage: upload.sh <stamp of backups/veweb-<stamp>.sql.gz>}

# For the Servidor page: when the last copy went up, or why it did not.
mark() {
  [ -d deploy/runtime ] || return 0
  rm -f deploy/runtime/offsite-ok deploy/runtime/offsite-failed
  printf '%s\n' "$2" >"deploy/runtime/$1"
  chmod 644 "deploy/runtime/$1"
}
fail() {
  echo "Off-site copy failed: $1"
  mark offsite-failed "$1"
  exit 1
}

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

set -- "backups/veweb-$STAMP.sql.gz"
[ -f "backups/uploads-$STAMP.tar.gz" ] && set -- "$@" "backups/uploads-$STAMP.tar.gz"
[ -f deploy/.env ] && set -- "$@" deploy/.env
[ -d deploy/tor ] && set -- "$@" deploy/tor
tar -cf "$WORK/backup.tar" "$@" || fail "tar"
age -r "$AGE_RECIPIENT" -o "$WORK/backup.tar.age" "$WORK/backup.tar" || fail "age"
NAME="veweb-$STAMP.tar.age"
rclone --config deploy/offsite/rclone.conf copyto --no-check-dest \
  "$WORK/backup.tar.age" "veweb-b2:$B2_BUCKET/$NAME" || fail "rclone"
mark offsite-ok "$NAME"
echo "Encrypted copy uploaded to B2: $NAME"
