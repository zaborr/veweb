#!/bin/sh
# Runs the action asked for on the Servidor page. Started by vw-task.path when
# the API leaves deploy/runtime/task. Only these actions exist:
#   status   refresh deploy/runtime/status
#   update   install the latest veweb (deploy/update.sh: backup first)
#   apt      apt-get update + upgrade (no new or removed packages)
#   reboot   restart the server
#   backup   database and uploads backup
#   restart  restart veweb's containers (no rebuild)
#   prune    free disk: old Docker images and build cache, apt cache, old logs
# The result goes to deploy/runtime/last-task (and its log to last-task.log).
set -u
cd "$(dirname "$0")/../.."
# Run as root on a checkout that may belong to another user: git must accept it.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$(pwd)"
DIR=deploy/runtime
[ -f "$DIR/task" ] || exit 0
mv "$DIR/task" "$DIR/task-running"
# Never two at once.
exec 9>"$DIR/.lock"
flock 9

get() { sed -n "s/^$1=//p" "$DIR/task-running" | head -n 1 | tr -cd 'A-Za-z0-9@._:+-'; }
ID=$(get id)
ACTION=$(get action)
BY=$(get by)
STARTED=$(date +%s)
LOG=$DIR/last-task.log
: >"$LOG"
chmod 644 "$LOG"
DETAIL=""
ok=0

result() {
  {
    printf 'id=%s\naction=%s\nby=%s\nstarted=%s\nfinished=%s\nok=%s\ndetail=%s\n' \
      "$ID" "$ACTION" "$BY" "$STARTED" "$1" "$ok" "$DETAIL"
  } >"$DIR/last-task.tmp" && chmod 644 "$DIR/last-task.tmp" && mv "$DIR/last-task.tmp" "$2"
}
free_kb() { df -Pk . | awk 'NR == 2 { print $4 }'; }
compose() { (cd deploy && docker compose "$@"); }

# Shown as running while it works.
result "" "$DIR/last-task"

case "$ACTION" in
  status)
    ok=1
    ;;
  update)
    if ./deploy/update.sh >"$LOG" 2>&1; then
      ok=1
      DETAIL=$(git rev-parse --short HEAD)
    fi
    ;;
  apt)
    export DEBIAN_FRONTEND=noninteractive
    # Waits for the automatic updates if they are running (up to 10 minutes).
    if apt-get -q -o DPkg::Lock::Timeout=600 update >"$LOG" 2>&1 &&
      apt-get -q -y -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef \
        -o Dpkg::Options::=--force-confold upgrade >>"$LOG" 2>&1; then
      ok=1
      DETAIL=$(sed -n 's/^\([0-9]*\) upgraded.*/\1/p' "$LOG" | tail -n 1)
      [ -n "$DETAIL" ] || DETAIL=0
    fi
    ;;
  reboot)
    # status.sh marks it done once the server is back.
    result "" "$DIR/reboot-pending"
    # Never in the middle of installing packages: up to 10 minutes.
    i=0
    while { pgrep -x 'apt|apt-get|dpkg' || pgrep -f 'bin/unattended-upgrade( |$)'; } >/dev/null && [ "$i" -lt 120 ]; do
      sleep 5
      i=$((i + 1))
    done
    # Docker first: the database closes cleanly and the containers start on boot.
    systemctl stop docker.socket docker >>"$LOG" 2>&1
    sync
    rm -f "$DIR/task-running"
    systemctl reboot --force >>"$LOG" 2>&1 || systemctl reboot --force --force >>"$LOG" 2>&1
    # Still here after two minutes: it did not restart. Back as it was.
    sleep 120
    echo "The server did not restart." >>"$LOG"
    rm -f "$DIR/reboot-pending"
    systemctl start docker >>"$LOG" 2>&1
    ;;
  backup)
    if ./deploy/backup.sh >"$LOG" 2>&1; then
      ok=1
      last=$(ls -t backups/veweb-*.sql.gz 2>/dev/null | head -n 1)
      DETAIL="$(du -h "$last" | cut -f1)"
      if [ -f deploy/offsite/config ]; then
        if grep -q '^Encrypted copy uploaded' "$LOG"; then DETAIL="$DETAIL · B2 ✓"; else DETAIL="$DETAIL · B2 ✗"; fi
      fi
    fi
    ;;
  restart)
    if compose restart api worker web >"$LOG" 2>&1; then ok=1; fi
    ;;
  prune)
    before=$(free_kb)
    {
      docker image prune -f
      docker builder prune -f --filter until=72h
      apt-get clean
      journalctl --vacuum-time=14d
    } >"$LOG" 2>&1
    ok=1
    DETAIL=$((($(free_kb) - before) / 1024))
    [ "$DETAIL" -lt 0 ] && DETAIL=0
    ;;
  *)
    echo "Unknown action: $ACTION" >"$LOG"
    ;;
esac

./deploy/host/status.sh
result "$(date +%s)" "$DIR/last-task"
rm -f "$DIR/task-running"
