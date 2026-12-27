#!/usr/bin/env bash
# Installs one version on a fresh Ubuntu 24.04 at GitHub, in the same way as the
# Owner does on the server, with the real names of its parts. Whether everything
# in it works is shown by rehearse.sh; this shows that the version can be fetched
# without signing in anywhere, is the one that was built, and starts.
#
#   try-release.sh <version> <fingerprint of its file> <address of the versions>
#
# GitHub only. Everything is made up and thrown away with the machine.
set -Eeuo pipefail

[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "This runs only at GitHub." >&2; exit 2; }
[ $# = 3 ] || { echo "Usage: try-release.sh <version> <fingerprint> <address of the versions>" >&2; exit 2; }
version="$1"
fingerprint="$2"
source="$3"
SITE=dromex.example.test
OWNER=owner.$SITE
APP=app.$SITE
file="dromex-$version.tar.gz"
fail() { trap - ERR; echo "::error title=Version $version::$1"; exit 1; }
trap 'fail "stopped at line $LINENO"' ERR
cd "$(mktemp -d)"

echo "== Fetch it, and look at its fingerprint"
curl --silent --show-error --fail --location --max-time 300 --remote-name-all "$source/v$version/$file" "$source/v$version/$file.sha256" || fail "it could not be fetched"
sha256sum --check --status "$file.sha256" || fail "it arrived damaged"
echo "$fingerprint  $file" | sha256sum --check --status || fail "it is not the file that was built"
tar -xzf "$file"
names="$(cut -d = -f 2 "dromex-$version/release.env" | tail -n 3 | sort)"
[ "$(grep -cE '^[a-z0-9./-]+@sha256:[0-9a-f]{64}$' <<< "$names")" = 3 ] || fail "a part has no fingerprint"

echo "== Install it"
if sudo test -e /root/.docker/config.json; then sudo rm /root/.docker/config.json; fi
# A program of GitHub's machine may already use the two ports. The real server is empty.
on_ports() { sudo ss -Hltnp '( sport = :80 or sport = :443 )'; }
sudo systemctl stop apache2 nginx 2> /dev/null || true
if [ -n "$(on_ports)" ]; then
  echo "Already on the ports of this machine: $(on_ports)"
  on_ports | grep -oE 'pid=[0-9]+' | cut -d = -f 2 | sort -u | xargs --no-run-if-empty sudo kill || true
  sleep 3
fi
# Only here: certificates made by Caddy itself, because the address is made up.
sudo install -d /etc/dromex
printf 'DROMEX_OWNER_ADDRESS=%s\nDROMEX_APP_ADDRESS=%s\nDROMEX_CERTIFICATES=local_certs\n' "$OWNER" "$APP" | sudo tee /etc/dromex/settings > /dev/null
said="$(sudo "./dromex-$version/dromex" setup "$SITE" 2>&1)" || fail "it could not be installed: $(tail -n 5 <<< "$said" | tr '\n' ' ')"
grep -q "DROMEX runs: https://$OWNER" <<< "$said" || fail "it did not say that it runs"

echo "== Look whether it works"
running="$(sudo docker ps --format '{{.Names}}' | grep '^dromex-' | xargs sudo docker inspect --format '{{.Config.Image}}' | sort)"
[ "$running" = "$names" ] || fail "other parts are running than the version names"
visit() { curl --silent --insecure --max-time 20 --resolve "$OWNER:443:127.0.0.1" --resolve "$APP:443:127.0.0.1" --output /dev/null --write-out '%{http_code}' "https://${2:-$OWNER}$1"; }
[ "$(visit /)" = 200 ] || fail "the dashboard does not open"
[ "$(visit / "$APP")" = 200 ] || fail "the daily work does not open"
[ "$(visit /ready)" = 200 ] || fail "it is not ready"
[ "$(visit /api/app/settings "$APP")" = 401 ] || fail "somebody who is not signed in sees the daily work"
[ "$(visit /api/session)" = 401 ] || fail "somebody who is not signed in is not refused"
status="$(sudo dromex status 2>&1 || true)"
grep -qE "^Version +$version$" <<< "$status" || fail "the status shows another version"
for part in front-door server database; do grep -qE "^$part +good$" <<< "$status" || fail "the status of $part is not good"; done
grep -qE '^Backup test +good' <<< "$status" || fail "the first backup is not good"
# Without a screen it stops at once. What it says shows that the commands of the Owner are open in this version.
if said="$(sudo dromex owner create < /dev/null 2>&1)"; then fail "an account was made without a person at the screen"; fi
grep -q 'This works only at a screen' <<< "$said" || fail "the Owner cannot make the account with this version"
echo "::notice title=Version $version::Fetched from ${source%%:*} without signing in, installed, and it works"
