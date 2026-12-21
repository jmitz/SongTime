#!/usr/bin/env bash
# Copy SongTime to the Raspberry Pi and restart it there.
#   ./scripts/deploy-pi.sh [ssh-host]      (default: songtime)
# The Pi's data/ (song database) and .env are never overwritten.
set -euo pipefail

host="${1:-songtime}"
repo_root="$(cd "$(dirname "$0")/.." && pwd)"

# Look the Pi up once (songtime.local -> IP) and connect to that address.
read -r pi_ip pi_name < <("$repo_root/scripts/pi-address.sh" "$host") || exit 1
[[ -n "${pi_ip:-}" ]] || exit 1
echo "Pi found at $pi_ip"
ssh_cmd=(ssh -o "HostName=$pi_ip" -o "HostKeyAlias=$pi_name")

rsync -az --delete -e "${ssh_cmd[*]}" \
  --exclude .git/ --exclude node_modules/ --exclude data/ --exclude .env \
  --exclude .vscode/ --exclude .codex/ \
  "$repo_root/" "$host:SongTime/"

"${ssh_cmd[@]}" "$host" 'command -v npm >/dev/null || { echo "Node not installed yet; run: sudo bash ~/SongTime/scripts/pi-setup.sh"; exit 0; }
  cd ~/SongTime && npm ci --omit=dev --no-audit --no-fund --loglevel=error &&
  if systemctl is-enabled --quiet songtime 2>/dev/null; then
    sudo -n systemctl restart songtime && echo "songtime restarted"
  else
    echo "Service not installed yet; run: sudo bash ~/SongTime/scripts/pi-setup.sh"
  fi'
