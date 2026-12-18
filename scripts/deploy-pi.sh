#!/usr/bin/env bash
# Copy SongTime to the Raspberry Pi and restart it there.
#   ./scripts/deploy-pi.sh [ssh-host]      (default: songtime)
# The Pi's data/ (song database) and .env are never overwritten.
set -euo pipefail

host="${1:-songtime}"
repo_root="$(cd "$(dirname "$0")/.." && pwd)"

rsync -az --delete \
  --exclude .git/ --exclude node_modules/ --exclude data/ --exclude .env \
  --exclude .vscode/ --exclude .codex/ \
  "$repo_root/" "$host:SongTime/"

ssh "$host" 'command -v npm >/dev/null || { echo "Node not installed yet; run: sudo bash ~/SongTime/scripts/pi-setup.sh"; exit 0; }
  cd ~/SongTime && npm ci --omit=dev --no-audit --no-fund --loglevel=error &&
  if systemctl is-enabled --quiet songtime 2>/dev/null; then
    sudo -n systemctl restart songtime && echo "songtime restarted"
  else
    echo "Service not installed yet; run: sudo bash ~/SongTime/scripts/pi-setup.sh"
  fi'
