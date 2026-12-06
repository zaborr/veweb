#!/bin/sh
# Lets superadmins look after this server from the web (Administración →
# Servidor): its state, system updates, restart, backup, freeing disk and
# updating veweb. Run once, as root, from anywhere:
#   sudo ./deploy/host/install.sh
# To turn it off:  sudo systemctl disable --now vw-task.path vw-status.timer
#
# The web never runs anything itself: the API leaves a request in
# deploy/runtime/task and these scripts, run by systemd, do only the actions
# named in task.sh.
set -eu
cd "$(dirname "$0")/../.."
DIR=$(pwd)

if [ "$(id -u)" -ne 0 ]; then
  echo "Run it as root (sudo)."
  exit 1
fi
command -v flock >/dev/null || {
  echo "flock is needed: apt install util-linux"
  exit 1
}

for unit in vw-task.service vw-task.path vw-status.service vw-status.timer; do
  sed "s#@DIR@#$DIR#g" "deploy/host/$unit" >"/etc/systemd/system/$unit"
done
chmod +x deploy/host/*.sh deploy/*.sh

# Shared with the API container, which runs as uid 1000 ("node").
mkdir -p deploy/runtime
chown 1000:1000 deploy/runtime
chmod 750 deploy/runtime
rm -f deploy/runtime/task deploy/runtime/task-running

systemctl daemon-reload
systemctl enable --now vw-task.path vw-status.timer
./deploy/host/status.sh
echo "Installed: Administración → Servidor."
