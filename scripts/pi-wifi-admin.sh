#!/usr/bin/env bash
# Lets the leader page manage the SongTime Pi's Wi-Fi (the Wi-Fi section of
# the leader menu: join, switch, forget, hotspot mode).
#
# Run once on the Pi, after scripts/pi-network.sh and scripts/pi-setup.sh:
#   sudo bash ~/SongTime/scripts/pi-wifi-admin.sh
# To take the permission away again (the Wi-Fi section then disappears):
#   sudo bash ~/SongTime/scripts/pi-wifi-admin.sh --remove
#
# What it changes:
#   - A polkit rule letting the songtime service's user scan for networks,
#     switch between them and save new ones through NetworkManager. The
#     service can't use sudo (NoNewPrivileges), and NetworkManager otherwise
#     only allows this for someone signed in at the Pi itself.
#   - SONGTIME_WIFI=on for the songtime service (a systemd drop-in), which
#     turns the leader page's Wi-Fi section on.
#   - The fallback timer's script, updated so hotspot mode keeps the hotspot
#     up while a known network is in range.
# Anyone with the admin password can then change the Pi's Wi-Fi from the
# leader page.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo." >&2; exit 1; }

REMOVE=0
[ "${1:-}" = "--remove" ] && REMOVE=1

SERVICE=/etc/systemd/system/songtime.service
RULE=/etc/polkit-1/rules.d/50-songtime-wifi.rules
DROPIN=/etc/systemd/system/songtime.service.d/wifi.conf
FALLBACK=/usr/local/sbin/songtime-wifi-fallback

[ -f "$SERVICE" ] || { echo "No $SERVICE; run scripts/pi-setup.sh first." >&2; exit 1; }
APP_USER="$(sed -n 's/^User=//p' "$SERVICE" | head -n1)"
[ -n "$APP_USER" ] || { echo "Couldn't find the service's User= in $SERVICE." >&2; exit 1; }
[[ "$APP_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || { echo "Unexpected user name: $APP_USER" >&2; exit 1; }

if [ "$REMOVE" -eq 1 ]; then
  rm -f "$RULE" "$DROPIN"
  echo "Removed $RULE and $DROPIN"
else
  mkdir -p "$(dirname "$RULE")"
  cat > "$RULE" <<EOF
// SongTime (scripts/pi-wifi-admin.sh): the songtime service, running as
// $APP_USER, may manage Wi-Fi for the leader page's Wi-Fi section.
polkit.addRule(function(action, subject) {
  if (subject.user == "$APP_USER" &&
      (action.id == "org.freedesktop.NetworkManager.network-control" ||
       action.id == "org.freedesktop.NetworkManager.settings.modify.system" ||
       action.id == "org.freedesktop.NetworkManager.wifi.scan")) {
    return polkit.Result.YES;
  }
});
EOF
  chmod 644 "$RULE"
  echo "Wrote $RULE"

  mkdir -p "$(dirname "$DROPIN")"
  cat > "$DROPIN" <<'EOF'
# SongTime (scripts/pi-wifi-admin.sh): turn on the leader page's Wi-Fi section.
[Service]
Environment=SONGTIME_WIFI=on
EOF
  chmod 644 "$DROPIN"
  echo "Wrote $DROPIN"

  install -D -m 755 "$SCRIPT_DIR/../deploy/songtime-wifi-fallback" "$FALLBACK"
  echo "Wrote $FALLBACK"
fi

systemctl daemon-reload
if systemctl is-active --quiet songtime; then
  systemctl restart songtime
  echo "Restarted songtime."
fi
echo "Done."
