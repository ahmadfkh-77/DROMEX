#!/usr/bin/env bash
# Packs one version of DROMEX for the server: the dromex command, the list of
# the parts, and the exact names of the three images. No secret and no record.
#
#   make-release.sh <version> <server image> <front door image> <database image> <folder for the result>
#
# A real version names its images with their fingerprint (name@sha256:...).
set -euo pipefail

[ $# = 5 ] || { echo "Usage: make-release.sh <version> <server image> <front door image> <database image> <folder>" >&2; exit 2; }
version="$1"
out="$(cd "$5" && pwd)"
[[ "$version" =~ ^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$ ]] || { echo "The version must look like 1.0.0." >&2; exit 2; }
cd "$(dirname "$0")"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
folder="$work/dromex-$version"
mkdir "$folder"
install -m 0755 dromex "$folder/"
install -m 0644 compose.yaml dromex-backup.service dromex-backup.timer dromex-nightly.service dromex-nightly.timer dromex-copies.conf laptop/DROMEX-Backups.ps1 "$folder/"
printf 'DROMEX_VERSION=%s\nDROMEX_SERVER_IMAGE=%s\nDROMEX_FRONT_DOOR_IMAGE=%s\nDROMEX_DATABASE_IMAGE=%s\n' "$version" "$2" "$3" "$4" > "$folder/release.env"

# The same content always gives the same file.
(cd "$work" && tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2026-01-01 00:00:00Z' -c "dromex-$version"/*) | gzip -n > "$out/dromex-$version.tar.gz"
(cd "$out" && sha256sum "dromex-$version.tar.gz" > "dromex-$version.tar.gz.sha256")
echo "$out/dromex-$version.tar.gz"
