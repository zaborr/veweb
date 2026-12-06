#!/bin/sh
# Writes deploy/runtime/status: how the server is, for the Servidor page.
# Run by vw-status.timer every 15 minutes, after booting, and by task.sh.
set -u
cd "$(dirname "$0")/../.."
# Run as root on a checkout that may belong to another user: git must accept it.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$(pwd)"
DIR=deploy/runtime
mkdir -p "$DIR"

now=$(date +%s)
boot=$((now - $(cut -d. -f1 /proc/uptime)))

# Asked for before the server booted (say, tapped while restarting): dropped.
for stale in task task-running; do
  if [ -f "$DIR/$stale" ] && [ "$(stat -c %Y "$DIR/$stale")" -lt "$boot" ]; then rm -f "$DIR/$stale"; fi
done
# After "Reiniciar servidor": it is back, so the restart worked.
if [ -f "$DIR/reboot-pending" ] && [ "$(stat -c %Y "$DIR/reboot-pending")" -lt "$boot" ]; then
  sed -e 's/^ok=.*/ok=1/' -e "s/^finished=.*/finished=$now/" "$DIR/reboot-pending" >"$DIR/last-task.tmp" &&
    mv "$DIR/last-task.tmp" "$DIR/last-task"
  rm -f "$DIR/reboot-pending"
fi

kv() { printf '%s=%s\n' "$1" "$2"; }
mem() { sed -n "s/^$1: *\([0-9]*\).*/\1/p" /proc/meminfo; }

# Newer versions on GitHub (git fetch at most every 15 minutes).
git fetch --quiet origin main 2>/dev/null

{
  kv checked "$now"
  kv uptime "$((now - boot))"
  kv load "$(cut -d' ' -f1-3 /proc/loadavg)"
  kv cpus "$(nproc 2>/dev/null || echo 1)"
  kv mem_total "$(mem MemTotal)"
  kv mem_avail "$(mem MemAvailable)"
  # Kilobytes: total and available on the disk holding the server.
  df -Pk . | awk 'NR == 2 { print "disk_total=" $2; print "disk_avail=" $4 }'
  kv services "$(cd deploy && docker compose ps -a --format '{{.Service}}:{{.State}}' 2>/dev/null | sort | tr '\n' ' ')"

  kv version "$(git rev-parse --short HEAD 2>/dev/null)"
  kv version_date "$(git log -1 --format=%ct 2>/dev/null)"
  kv updates "$(git rev-list --count HEAD..origin/main 2>/dev/null || echo 0)"
  kv updates_latest "$(git log -1 --no-merges --format=%s origin/main 2>/dev/null | cut -c 1-120)"

  last=$(ls -t backups/veweb-*.sql.gz 2>/dev/null | head -n 1)
  if [ -n "$last" ]; then
    kv backup_last "$(stat -c %Y "$last")"
    kv backup_size "$(stat -c %s "$last")"
  fi

  if [ -f deploy/offsite/config ]; then kv offsite on; else kv offsite off; fi
  [ -f "$DIR/offsite-ok" ] && kv offsite_ok "$(stat -c %Y "$DIR/offsite-ok")"
  if [ -f "$DIR/offsite-failed" ]; then
    kv offsite_failed "$(stat -c %Y "$DIR/offsite-failed")"
    kv offsite_error "$(head -n 1 "$DIR/offsite-failed" | cut -c 1-80)"
  fi

  # What "Actualizar sistema" would install (lists refreshed by the system's apt timer).
  if command -v apt-get >/dev/null; then
    plan=$(apt-get -s -o Debug::NoLocking=1 upgrade 2>/dev/null | grep '^Inst ')
    kv apt_pending "$(printf '%s' "$plan" | grep -c '^Inst ')"
    kv apt_security "$(printf '%s' "$plan" | grep -ci 'security')"
    if dpkg-query -W -f='${Status}' unattended-upgrades 2>/dev/null | grep -q 'install ok installed' &&
      apt-config dump 2>/dev/null | grep -Eq '^APT::Periodic::Unattended-Upgrade "(1|always)"'; then
      kv unattended on
    else
      kv unattended off
    fi
  fi
  if [ -f /var/run/reboot-required ]; then kv reboot 1; else kv reboot 0; fi
} >"$DIR/status.tmp" && chmod 644 "$DIR/status.tmp" && mv "$DIR/status.tmp" "$DIR/status"
