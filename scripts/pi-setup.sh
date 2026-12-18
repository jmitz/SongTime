#!/usr/bin/env bash
# One-time Raspberry Pi setup for SongTime. Run on the Pi as:
#   sudo bash ~/SongTime/scripts/pi-setup.sh
# Expects the app in ~/SongTime of the invoking user (copied by deploy-pi.sh).
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo." >&2; exit 1; }
APP_USER="${SUDO_USER:?Run with sudo from the app user account}"
APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
APP_DIR="$APP_HOME/SongTime"
[ -f "$APP_DIR/server.js" ] || { echo "SongTime not found in $APP_DIR." >&2; exit 1; }
[ -f "$APP_DIR/.env" ] || { echo "Missing $APP_DIR/.env with ADMIN_PASSWORD." >&2; exit 1; }

echo "== Installing Node.js and npm"
apt-get update -q
apt-get install -y -q nodejs npm sqlite3

echo "== Installing app dependencies"
sudo -u "$APP_USER" -H bash -c "cd '$APP_DIR' && npm ci --omit=dev --no-audit --no-fund"
mkdir -p "$APP_DIR/data"
chown "$APP_USER:$APP_USER" "$APP_DIR/data"
chmod 600 "$APP_DIR/.env"

echo "== Restricting SSH to key login"
# Only disable passwords when the app user already has a key, to avoid lockout.
if [ -s "$APP_HOME/.ssh/authorized_keys" ]; then
  cat > /etc/ssh/sshd_config.d/01-songtime-keys-only.conf <<'EOF'
# Added by SongTime pi-setup.sh: key-only SSH (sshd uses the first value set).
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
  sshd -t
  systemctl reload ssh
  echo "Password SSH login disabled; existing sessions stay open."
else
  echo "No authorized_keys for $APP_USER; leaving password login enabled." >&2
fi

echo "== Installing the songtime service"
sed -e "s#/home/jdmitz#$APP_HOME#g" -e "s#^User=.*#User=$APP_USER#" -e "s#^Group=.*#Group=$APP_USER#" \
  "$APP_DIR/deploy/songtime.service" > /etc/systemd/system/songtime.service
# Let deploy-pi.sh and sync-pi.js control the app without a password, and nothing else.
cat > /etc/sudoers.d/songtime <<EOF
$APP_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart songtime, /usr/bin/systemctl status songtime, /usr/bin/systemctl stop songtime, /usr/bin/systemctl start songtime
EOF
chmod 440 /etc/sudoers.d/songtime
visudo -cf /etc/sudoers.d/songtime
systemctl daemon-reload
systemctl enable --now songtime
sleep 3
systemctl --no-pager --lines=5 status songtime || true
echo "== Done. Open http://$(hostname).local:3000/"
