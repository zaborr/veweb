#!/bin/sh
# Installs the latest version from GitHub: backup first, then rebuild and
# restart. Migrations run when the API starts.
#   ./deploy/update.sh
set -eu
cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "There are local changes in versioned files; nothing was updated:"
  git status --short --untracked-files=no
  exit 1
fi

git fetch --quiet origin
if [ "$(git rev-list --count HEAD..origin/main)" -eq 0 ]; then
  echo "Already up to date ($(git log -1 --no-merges --format='%h %s'))."
  exit 0
fi
git log --oneline --no-merges HEAD..origin/main

# From deploy/: Compose reads compose.yml, .env and compose.override.yml there.
compose() { (cd deploy && docker compose "$@"); }

if compose ps --status running --services 2>/dev/null | grep -qx db; then
  sh deploy/backup.sh
fi
git merge --ff-only --quiet origin/main
compose up -d --build --remove-orphans
docker image prune -f >/dev/null
echo "Updated to $(git log -1 --no-merges --format='%h %s')."
