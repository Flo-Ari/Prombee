#!/bin/sh
# Remove the native package and this user's Prombee data. Never elevate data cleanup.
set -eu
if [ "$(id -u)" = 0 ] && [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
  echo 'Run prombee-uninstall as your desktop user, without sudo.' >&2; exit 1
fi
mode=${1:-auto}
case "$mode" in auto|--rpm|--deb) ;; *) echo 'Usage: uninstall.sh [--rpm|--deb]' >&2; exit 2 ;; esac
if [ "$mode" = auto ]; then
  if command -v rpm >/dev/null 2>&1 && rpm -q prombee >/dev/null 2>&1; then mode=--rpm
  elif command -v dpkg-query >/dev/null 2>&1 && [ "$(dpkg-query -W -f='${db:Status-Status}' prombee 2>/dev/null || true)" = installed ]; then mode=--deb
  else echo 'No installed Prombee package found.' >&2; exit 1
  fi
fi
case "$mode" in
  --rpm) manager=$(command -v dnf || command -v yum || true); action=remove ;;
  --deb) manager=$(command -v apt-get || true); action=purge ;;
esac
[ -n "$manager" ] || { echo 'The system package manager is unavailable.' >&2; exit 1; }
printf 'Close Prombee. Remove it and DELETE local prompts, attachments, settings and caches? [y/N] '
read -r answer || exit 1
case "$answer" in y|Y|yes|YES) ;; *) echo 'Cancelled.'; exit 0 ;; esac
# Stage the stdlib-only helper before the package manager removes its source.
application=$(CDPATH= cd -- "$(dirname -- "$0")/../share/prombee" && pwd)
staging=$(mktemp -d "${TMPDIR:-/tmp}/prombee-uninstall.XXXXXXXX")
trap 'rm -rf "$staging"' EXIT HUP INT TERM
cp "$application/backend/prombee/adapters/uninstall.py" "$staging/cleanup.py"
if [ "$(id -u)" = 0 ]; then "$manager" -y "$action" prombee
elif command -v pkexec >/dev/null 2>&1; then pkexec "$manager" -y "$action" prombee
elif command -v sudo >/dev/null 2>&1; then sudo "$manager" -y "$action" prombee
else echo 'Administrator authorization is unavailable.' >&2; exit 1
fi
# Called after successful removal in the original user's environment.
python3 "$staging/cleanup.py" --application "$application"
echo 'Prombee and its local application data have been removed.'
