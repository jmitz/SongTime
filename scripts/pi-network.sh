#!/usr/bin/env bash
# Network setup for the SongTime Raspberry Pi (Zero 2 W):
#   - Wi-Fi profiles for the home networks, preferring the first one listed.
#   - A fallback hotspot ("songtime"): when no known network is in range the
#     Pi starts its own Wi-Fi network; phones join it and open
#     http://10.42.0.1:3000. While nobody is on the hotspot, the Pi checks
#     every few minutes for a known network and goes back to it.
#   - Ethernet over USB: with a data cable in the Pi's middle "USB" port, the
#     Pi becomes a network adapter for the computer it is plugged into and is
#     reachable at 10.12.194.1 (the computer gets an address by DHCP).
#
# Run on the Pi itself:
#   sudo bash ~/SongTime/scripts/pi-network.sh
# Or with the Pi's SD card in another Linux machine (both partitions mounted):
#   sudo bash scripts/pi-network.sh --card /media/$USER/rootfs /media/$USER/bootfs
#
# The passwords are asked for (or taken from WIFI_PASSWORD and
# HOTSPOT_PASSWORD); they are written only to the Pi's root-only
# NetworkManager profiles. Running it again is safe.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

WIFI_NETWORKS=("Lothlorien" "Lothlorien_ext")   # first = most preferred
HOTSPOT_SSID="songtime"
HOTSPOT_NAME="SongTime hotspot"
HOTSPOT_ADDRESS="10.42.0.1/24"
USB_ADDRESS="10.12.194.1/28"     # the address rpi-usb-gadget uses
USB_OVERLAY="dtoverlay=dwc2,dr_mode=peripheral"

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo." >&2; exit 1; }

if [ "${1:-}" = "--card" ]; then
  ROOT="${2:?Give the rootfs mount point of the card}"
  BOOT="${3:?Give the bootfs mount point of the card}"
  LIVE=0
else
  ROOT=""
  BOOT="/boot/firmware"
  LIVE=1
fi
NM_DIR="$ROOT/etc/NetworkManager/system-connections"
[ -d "$NM_DIR" ] || { echo "No $NM_DIR; is that the Pi's root filesystem?" >&2; exit 1; }
[ -f "$BOOT/config.txt" ] && [ -f "$BOOT/cmdline.txt" ] \
  || { echo "No config.txt/cmdline.txt in $BOOT; is that the Pi's boot partition?" >&2; exit 1; }

ask_password() { # variable name, prompt
  if [ -z "${!1:-}" ]; then
    read -r -s -p "$2: " "$1"
    echo
  fi
  local value="${!1}"
  [ "${#value}" -ge 8 ] || { echo "A WPA password has at least 8 characters." >&2; exit 1; }
}
ask_password WIFI_PASSWORD "Wi-Fi password for ${WIFI_NETWORKS[*]}"
ask_password HOTSPOT_PASSWORD "Password for the '$HOTSPOT_SSID' hotspot"

profile_uuid() { # file: keep the profile's id when rewriting it, so NetworkManager
  # updates the connection in place instead of dropping and re-adding it.
  local existing
  existing=$(sed -n 's/^uuid=//p' "$NM_DIR/$1" 2>/dev/null | head -n1)
  printf '%s' "${existing:-$(cat /proc/sys/kernel/random/uuid)}"
}

write_profile() { # file, contents on stdin
  local file="$NM_DIR/$1"
  ( umask 077; cat > "$file.tmp" )
  chown 0:0 "$file.tmp"
  chmod 600 "$file.tmp"
  mv "$file.tmp" "$file"
  echo "Wrote $file"
}

write_root_file() { # path under the Pi's root, mode; contents on stdin
  mkdir -p "$(dirname "$ROOT$1")"
  cat > "$ROOT$1"
  chmod "$2" "$ROOT$1"
  echo "Wrote $ROOT$1"
}

echo "== Wi-Fi"
priority=$(( ${#WIFI_NETWORKS[@]} * 10 ))
for ssid in "${WIFI_NETWORKS[@]}"; do
  file="songtime-wifi-$ssid.nmconnection"
  write_profile "$file" <<EOF
[connection]
id=$ssid
uuid=$(profile_uuid "$file")
type=wifi
autoconnect=true
autoconnect-priority=$priority

[wifi]
mode=infrastructure
ssid=$ssid
# 2 = power saving off. With it on, the Pi Zero answers slowly and unevenly
# and phones and tablets often fail to find songtime.local.
powersave=2

[wifi-security]
key-mgmt=wpa-psk
psk=$WIFI_PASSWORD

[ipv4]
method=auto

[ipv6]
method=auto
EOF
  priority=$(( priority - 10 ))
done

echo "== Fallback hotspot"
# Not autoconnected: the songtime-wifi-fallback timer below decides when it
# runs, so it never takes over while a known network is in range. (Hotspot
# mode on the leader page sets it to autoconnect; running this script again
# turns hotspot mode off.)
file="songtime-hotspot.nmconnection"
write_profile "$file" <<EOF
[connection]
id=$HOTSPOT_NAME
uuid=$(profile_uuid "$file")
type=wifi
interface-name=wlan0
autoconnect=false

[wifi]
mode=ap
ssid=$HOTSPOT_SSID
powersave=2
band=bg
channel=6

[wifi-security]
key-mgmt=wpa-psk
proto=rsn
pairwise=ccmp
group=ccmp
# pmf=1 (off) keeps it plain WPA2. Otherwise NetworkManager also offers WPA3
# (SAE), which the Pi's Wi-Fi chip can't do as a hotspot, and phones then
# report a wrong password.
pmf=1
psk=$HOTSPOT_PASSWORD

[ipv4]
method=shared
address1=$HOTSPOT_ADDRESS

[ipv6]
method=disabled
EOF

install -D -m 755 "$SCRIPT_DIR/../deploy/songtime-wifi-fallback" "$ROOT/usr/local/sbin/songtime-wifi-fallback"
echo "Wrote $ROOT/usr/local/sbin/songtime-wifi-fallback"

write_root_file /etc/systemd/system/songtime-wifi-fallback.service 644 <<'EOF'
[Unit]
Description=Start the SongTime hotspot when no known Wi-Fi is in range
After=NetworkManager.service
Wants=NetworkManager.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/songtime-wifi-fallback
EOF

write_root_file /etc/systemd/system/songtime-wifi-fallback.timer 644 <<'EOF'
[Unit]
Description=Check every few minutes whether the SongTime hotspot is needed

[Timer]
# Give NetworkManager time to join a known network after boot.
OnBootSec=90s
OnUnitActiveSec=4min

[Install]
WantedBy=timers.target
EOF
mkdir -p "$ROOT/etc/systemd/system/timers.target.wants"
ln -sf /etc/systemd/system/songtime-wifi-fallback.timer \
  "$ROOT/etc/systemd/system/timers.target.wants/songtime-wifi-fallback.timer"

echo "== Ethernet over USB"
# NetworkManager leaves USB gadget interfaces alone by default
# (85-nm-unmanaged.rules); let it manage usb0 so the profile below starts.
write_root_file /etc/udev/rules.d/86-songtime-usb-gadget.rules 644 <<'EOF'
# SongTime: let NetworkManager manage the USB gadget network interface
SUBSYSTEM=="net", ENV{DEVTYPE}=="gadget", ENV{NM_UNMANAGED}="0"
EOF
# The Pi hands out addresses (USB and hotspot) but no gateway or DNS server,
# so a computer or phone keeps using its own internet instead of the Pi.
write_root_file /etc/NetworkManager/dnsmasq-shared.d/91-songtime-usb-no-gateway.conf 644 <<'EOF'
# SongTime: no default route or DNS for computers on the USB link
dhcp-option=3
dhcp-option=6
EOF
# The same setup "rpi-usb-gadget on" makes, so that tool can manage it later:
# load g_ether at boot, put the port in device mode, and have the Pi hand the
# computer on the cable an address ("shared").
[ -f "$ROOT/usr/lib/modprobe.d/g_ether.conf" ] \
  || echo "Note: rpi-usb-gadget is not installed; using plain g_ether." >&2
write_root_file /etc/modules-load.d/usb-gadget.conf 644 <<'EOF'
g_ether
EOF
if ! grep -q "^$USB_OVERLAY\$" "$BOOT/config.txt"; then
  cp -p "$BOOT/config.txt" "$BOOT/config.txt.songtime-bak"
  printf '\n[all]\n%s\n' "$USB_OVERLAY" >> "$BOOT/config.txt"
  echo "Enabled USB device mode in $BOOT/config.txt"
fi
file="USB Gadget (shared).nmconnection"
write_profile "$file" <<EOF
[connection]
id=USB Gadget (shared)
uuid=$(profile_uuid "$file")
type=ethernet
interface-name=usb0
autoconnect=true
autoconnect-priority=10

[ipv4]
method=shared
address1=$USB_ADDRESS

[ipv6]
method=disabled
EOF
[ -x "$ROOT/usr/sbin/dnsmasq" ] \
  || echo "Warning: dnsmasq is missing, so the Pi cannot hand out addresses." >&2

if [ "$LIVE" -eq 1 ]; then
  nmcli connection reload
  systemctl daemon-reload
  systemctl enable --now songtime-wifi-fallback.timer
  echo "Done. Wi-Fi and hotspot settings are active now."
  echo "To manage Wi-Fi from the leader page: sudo bash $SCRIPT_DIR/pi-wifi-admin.sh"
else
  sync
  echo "Done. Unmount the card, put it back in the Pi and power it up."
fi
