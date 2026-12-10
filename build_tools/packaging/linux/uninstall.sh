#!/bin/sh
# Remove the application only. Never remove prompt collections or user data.
set -eu
mode=${1:-auto}
case "$mode" in auto|--rpm|--deb) ;; *) echo 'Usage: uninstall.sh [--rpm|--deb]' >&2; exit 2 ;; esac
if [ "$mode" = auto ]; then
  if command -v rpm >/dev/null 2>&1 && rpm -q prombee >/dev/null 2>&1; then mode=--rpm
  elif command -v dpkg-query >/dev/null 2>&1 && [ "$(dpkg-query -W -f='${db:Status-Status}' prombee 2>/dev/null || true)" = installed ]; then mode=--deb
  else echo 'No installed Prombee package found.' >&2; exit 1
  fi
fi
case "$mode" in
  --rpm) manager=$(command -v dnf || command -v yum || true) ;;
  --deb) manager=$(command -v apt-get || true) ;;
esac
[ -n "$manager" ] || { echo 'The system package manager is unavailable.' >&2; exit 1; }
printf 'Save your work and close Prombee. Remove the application and keep all user data? [y/N] '
read -r answer || exit 1
case "$answer" in y|Y|yes|YES) ;; *) echo 'Cancelled.'; exit 0 ;; esac
if [ "$(id -u)" = 0 ]; then exec "$manager" -y remove prombee
elif command -v pkexec >/dev/null 2>&1; then exec pkexec "$manager" -y remove prombee
elif command -v sudo >/dev/null 2>&1; then exec sudo "$manager" -y remove prombee
else echo 'Administrator authorization is unavailable.' >&2; exit 1
fi
