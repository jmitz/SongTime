#!/usr/bin/env bash
# Print the IP address of the Pi so scripts can connect to it directly.
#   ./scripts/pi-address.sh [ssh-host]     (default: songtime)
# Reads the hostname from the ssh config entry (e.g. songtime.local) and looks
# it up. .local names are looked up with avahi-resolve, which waits longer for
# the Pi to answer than the normal lookup ssh uses, and is tried a few times.
# Prints "<ip> <hostname>"; the hostname is what the saved ssh host key is
# stored under.
set -euo pipefail

host="${1:-songtime}"
name="$(ssh -G "$host" 2>/dev/null | awk '$1 == "hostname" { print $2; exit }')"
name="${name:-$host}"

if [[ "$name" =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
  echo "$name $name"
  exit 0
fi

ip=""
for attempt in 1 2 3; do
  if [[ "$name" == *.local ]] && command -v avahi-resolve >/dev/null; then
    ip="$(timeout 6 avahi-resolve -4 -n "$name" 2>/dev/null | awk 'NF == 2 { print $2; exit }')" || true
  fi
  if [[ -z "$ip" ]]; then
    ip="$(getent ahostsv4 "$name" 2>/dev/null | awk '{ print $1; exit }')" || true
  fi
  [[ -n "$ip" ]] && break
  echo "Looking for $name (attempt $attempt of 3 found nothing)..." >&2
  sleep 2
done

if [[ -z "$ip" ]]; then
  echo "Could not find $name on the network. Is the Pi on and connected?" >&2
  echo "Other ways in: USB link 10.12.194.1, hotspot 10.42.0.1 (see README: Reaching the Pi)." >&2
  exit 1
fi

echo "$ip $name"
