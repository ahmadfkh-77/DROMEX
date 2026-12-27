#!/usr/bin/env bash
# Plays the whole life of the server on a fresh Ubuntu 24.04 at GitHub: install,
# backups, the laptop's key, an update, a failed update, the way back, made-up
# records, and everything deleted and restored (DEC-720, DEC-721).
#
# GitHub only. Everything is made up and thrown away with the machine. The logs
# are public: no secret and no key is ever printed.
set -Eeuo pipefail

if [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  echo "This rehearsal runs only at GitHub." >&2
  exit 2
fi
cd "$(dirname "$0")/.."

OUT="$RUNNER_TEMP/dromex-life"
SITE=dromex.example.test
OWNER=owner.$SITE
APP=app.$SITE
BACKUPS=/var/lib/dromex/copies/backups
DATABASE_IMAGE=postgres:18.6-trixie
mkdir -p "$OUT/releases"

step=""
begin() { step="$1"; echo "== $step"; }
# As an annotation, which can be read without signing in. Never with a secret in it.
tell() {
  local words="$2"
  if [ -s "$OUT/look-for.txt" ]; then words="$(printf '%s\n' "$words" | grep -avFf "$OUT/look-for.txt" || true)"; fi
  words="${words//'%'/%25}"
  words="${words//$'\r'/}"
  echo "::$1 title=Server life::${words//$'\n'/%0A}"
}
fail() {
  trap - ERR
  tell error "$step: $1"
  # Everything here is made up, so the details may be read.
  local details; details="$(sudo tail -n 25 /var/log/dromex.log 2> /dev/null || true)"
  if [ -n "$details" ]; then tell warning "$details"; fi
  exit 1
}
trap 'fail "stopped at line $LINENO"' ERR
# For a check that the rest does not need: it goes on, and fails at the end.
mistakes=""
later() { tell error "$step: $1"; mistakes="yes"; }

# Runs dromex, keeps what it says, and gives back whether it worked.
attempt() { sudo dromex "$@" > "$OUT/said.log" 2>&1; }
works() { attempt "$@" || fail "dromex $1 did not work: $(last_words)"; }
said() { grep -q -- "$1" "$OUT/said.log" || fail "it did not say: $1. It said: $(last_words)"; }
# What it said last, without the secrets of the paper.
last_words() { tr -d '\r' < "$OUT/said.log" | grep -avE '([0-9a-z]{4} ){3}' | tail -n 8; }
# With a person at the screen: at_screen <command> [<question> <answer>]...
# Every answer is typed only when its question is on the screen.
at_screen() {
  local command="$1" seen=0; shift
  rm -f "$OUT/ended"
  sudo rm -f "$OUT/screen.log"
  touch "$OUT/screen.log"
  while [ $# -gt 0 ]; do
    for _ in $(seq 1 600); do
      if [ -e "$OUT/ended" ]; then return 0; fi
      if tail -c "+$((seen + 1))" "$OUT/screen.log" | grep -aF -- "$1" > /dev/null; then break; fi
      sleep 0.2
    done
    seen="$(stat -c %s "$OUT/screen.log")"
    printf '%s\n' "$2"
    shift 2
  done | { code=0; sudo script --quiet --return --flush --command "$command" "$OUT/screen.log" > "$OUT/said.log" 2>&1 || code=$?; touch "$OUT/ended"; exit $code; }
}
BACKUP_PASSWORD='Password of the backup (not shown)'
PAPER_1='Password of the backups, from the paper'
PAPER_2='Secret of the server, from the paper'
sql() { sudo docker exec --user postgres dromex-database-1 psql -XqAt -d "${2:-dromex}" -c "$1"; }
visit() { curl --silent --insecure --max-time 20 --resolve "$OWNER:443:127.0.0.1" --resolve "$APP:443:127.0.0.1" "$@"; }
newest() { sudo sed -n 's/^newest=//p' $BACKUPS/status.txt; }

begin "The scripts have no known mistake"
# SC2024: the files that sudo's words go into are ours, on purpose.
found="$(shellcheck --format=gcc --severity=warning --exclude=SC2024 vps/dromex vps/make-release.sh vps/rehearse.sh docker/rehearse-server-package.sh 2>&1 || true)"
if [ -n "$found" ]; then later "$found"; fi

begin "Build three versions"
docker build --quiet --file apps/api/Dockerfile --tag dromex-server:1.0.0 . > /dev/null
docker build --quiet --file apps/web/Dockerfile --target front-door --tag dromex-front-door:1.0.0 . > /dev/null
docker pull --quiet "$DATABASE_IMAGE" > /dev/null
# 1.0.1 has the same tables. 1.1.0 has one table more and works. 1.2.0 has another one, and a server that does not start.
docker tag dromex-server:1.0.0 dromex-server:1.0.1
# with_table <new version> <old version> <number> <name> [<one more change>]
with_table() {
  docker build --quiet --tag "dromex-server:$1" - > /dev/null <<DOCKERFILE
FROM dromex-server:$2
USER 0:0
RUN echo 'CREATE TABLE dromex_$4 (id integer PRIMARY KEY);' > apps/api/migrations/dromex/$3_$4.sql \
 && sed -i "s/^];/  { id: '$3', name: '$4', file: '$3_$4.sql' },\n];/" apps/api/src/db/dromex-migrations.ts \
 && sed -i "s/^export const SERVER_ACCESS.*/&\n  dromex_$4: READ,/" apps/api/src/db/database-users.ts \
 && [ "\$(grep -c $4 apps/api/src/db/dromex-migrations.ts apps/api/src/db/database-users.ts | cut -d : -f 2 | tr '\n' ' ')" = "1 1 " ] \
 && ${5:-true}
USER 10001:10001
DOCKERFILE
}
with_table 1.1.0 1.0.0 0098 rehearsal_one
with_table 1.2.0 1.1.0 0099 rehearsal_two "sed -i '1i throw new Error(\"made-up mistake\");' apps/api/src/server.ts"
for version in 1.0.0 1.0.1 1.1.0 1.2.0; do
  mkdir -p "$OUT/releases/v$version"
  bash vps/make-release.sh "$version" "dromex-server:$version" dromex-front-door:1.0.0 "$DATABASE_IMAGE" "$OUT/releases/v$version" > /dev/null
done
mkdir -p "$OUT/releases/v1.0.9"
head -c 5000 "$OUT/releases/v1.0.1/dromex-1.0.1.tar.gz" > "$OUT/releases/v1.0.9/dromex-1.0.9.tar.gz"
sed 's/1\.0\.1/1.0.9/' "$OUT/releases/v1.0.1/dromex-1.0.1.tar.gz.sha256" > "$OUT/releases/v1.0.9/dromex-1.0.9.tar.gz.sha256"

begin "Install"
tar -xzf "$OUT/releases/v1.0.0/dromex-1.0.0.tar.gz" -C "$OUT"
sudo systemctl stop apache2 nginx 2> /dev/null || true
sudo systemctl start ssh
if "$OUT/dromex-1.0.0/dromex" setup $SITE > "$OUT/said.log" 2>&1; then fail "it worked without sudo"; fi
said "sudo dromex setup"
# Only here: certificates made by Caddy itself, and versions out of a folder.
sudo install -d /etc/dromex
printf 'DROMEX_OWNER_ADDRESS=%s\nDROMEX_APP_ADDRESS=%s\nDROMEX_CERTIFICATES=local_certs\nDROMEX_RELEASE_SOURCE=file://%s\n' "$OWNER" "$APP" "$OUT/releases" | sudo tee /etc/dromex/settings > /dev/null
started=$SECONDS
sudo "$OUT/dromex-1.0.0/dromex" setup $SITE > "$OUT/said.log" 2>&1 || fail "$(last_words)"
said "DROMEX runs: https://$OWNER"
echo "::notice title=Server life::Installed in $((SECONDS - started)) seconds"
cp "$OUT/said.log" "$OUT/setup.log"
works setup $SITE
[ "$(sudo ls /etc/dromex/secrets | wc -l)" = 6 ] || fail "there are not six secrets"
secrets() { sudo sh -c 'for file in /etc/dromex/secrets/*; do sed "s/^1://" "$file"; echo; done' | grep .; }
secrets > "$OUT/look-for.txt"

begin "Only the front door is open, and every part has as little as possible"
ports="$(sudo docker ps --format '{{.Names}} {{.Ports}}' | grep -- '->' | cut -d ' ' -f 1)"
[ "$ports" = dromex-front-door-1 ] || fail "open to the outside: $ports"
for part in front-door server database; do
  read -r read_only drop new <<< "$(sudo docker inspect --format '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}}' dromex-$part-1)"
  [ "$read_only $drop $new" = "true [ALL] [no-new-privileges:true]" ] || fail "$part has more rights than it needs"
done
if sudo docker exec dromex-front-door-1 nc -z -w 3 database 5432 2> /dev/null; then fail "the front door reaches the database"; fi
sudo docker exec dromex-front-door-1 nc -z -w 3 server 3000 || fail "the front door does not reach the server"
if sudo docker exec dromex-server-1 node -e "fetch('https://example.com', { signal: AbortSignal.timeout(5000) }).then(() => process.exit(0), () => process.exit(1))"; then fail "the server reaches the internet"; fi

begin "The front door shows each address only its own part"
expect() {
  local want="$1"; shift
  local got; got="$(visit --output /dev/null --write-out '%{http_code}' "$@")"
  [ "$got" = "$want" ] || fail "expected $want, got $got: ${*: -1}"
}
expect 200 "https://$OWNER/"
expect 200 "https://$OWNER/owner/devices"
expect 200 "https://$OWNER/ready"
expect 401 "https://$OWNER/api/session"
expect 404 "https://$OWNER/api/device/sign-in"
expect 404 "https://$OWNER/assets/not-there.js"
expect 404 "https://$APP/"
expect 404 "https://$APP/api/session"
expect 404 "https://$APP/ready"
[ "$(visit --output /dev/null --write-out '%{http_code}' --request POST --header 'content-type: application/json' --data '{}' "https://$APP/api/device/sign-in")" = 400 ] || fail "the apps do not reach their sign-in"
[ "$(curl --silent --output /dev/null --write-out '%{http_code} %{redirect_url}' --resolve "$OWNER:80:127.0.0.1" "http://$OWNER/")" = "308 https://$OWNER/" ] || fail "http is not sent on to https"
visit "https://$OWNER/" | grep '<title>DROMEX</title>' > /dev/null || fail "that is not the dashboard"

begin "Every answer carries the protections (gate B16)"
for address in "https://$OWNER/" "https://$OWNER/api/session" "https://$APP/api/device/sign-in" "https://$APP/"; do
  visit --output /dev/null --dump-header "$OUT/headers.txt" "$address"
  for header in 'strict-transport-security: max-age=31536000' 'x-content-type-options: nosniff' 'x-frame-options: DENY' 'referrer-policy: no-referrer' "content-security-policy: default-src 'none'" 'permissions-policy: camera=()' 'cross-origin-opener-policy: same-origin'; do
    grep -qi "^$header" "$OUT/headers.txt" || fail "$address does not send $header"
  done
  if grep -qiE '^(server|via|x-powered-by):' "$OUT/headers.txt"; then fail "$address says what it is made of"; fi
done
visit --output /dev/null --dump-header - "https://$OWNER/api/session" | grep -i '^cache-control: .*no-store' > /dev/null || fail "an answer with a person's details may be kept"

begin "The pages work under these protections, in a real browser"
(cd apps/web && DROMEX_FRONT_DOOR_ADDRESS="$OWNER" npx playwright test -c playwright.front-door.config.ts) > "$OUT/pages.log" 2>&1 || later "a page does not work: $(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$OUT/pages.log" | tail -n 40)"
pages="$(sed -nE 's/^ *([0-9]+) passed.*/\1/p' "$OUT/pages.log")"
[ "${pages:-0}" -gt 100 ] || later "only ${pages:-0} page tests passed"
echo "::notice title=Server life::$pages page tests passed behind the front door"

begin "A stranger is stopped, their neighbour is not"
# Two computers with an address of their own, on a cable to this one.
sudo ip link add dromex-lan type bridge && sudo ip addr add 203.0.113.1/24 dev dromex-lan && sudo ip link set dromex-lan up
number=66
for who in stranger neighbour; do
  sudo ip netns add $who
  sudo ip link add $who-out type veth peer name eth0 netns $who
  sudo ip link set $who-out master dromex-lan up
  sudo ip -n $who addr add 203.0.113.$number/24 dev eth0 && sudo ip -n $who link set eth0 up
  number=$((number + 1))
done
guess() {
  local who="$1"; shift
  sudo ip netns exec "$who" curl --silent --insecure --max-time 20 --resolve "$OWNER:443:203.0.113.1" --output /dev/null --write-out '%{http_code}' \
    --header "origin: https://$OWNER" --header 'content-type: application/json' --data "{\"email\":\"nobody-$RANDOM@synthetic.invalid\",\"password\":\"a synthetic wrong passphrase\"}" "$@" "https://$OWNER/api/auth/sign-in/email"
}
got=""
for try in 1 2 3 4 5 6; do got="$got $(guess stranger --header "x-forwarded-for: 198.51.100.$try")"; done
[ "$got" = " 401 401 401 401 401 429" ] || fail "the stranger got$got"
[ "$(guess neighbour)" = 401 ] || fail "the neighbour is stopped too"

begin "Backups are made and tested by themselves"
first="$(newest)"
[ "$(sudo stat -c '%a %U:%G' $BACKUPS "$BACKUPS/$first" | tr '\n' ' ')" = "2750 root:dromex-copies 640 root:dromex-copies " ] || fail "the backups have other rights"
for timer in dromex-backup dromex-nightly; do systemctl is-active --quiet $timer.timer || fail "$timer does not run by itself"; done
# Every minute instead of every 30, to see it happen.
sudo mkdir -p /etc/systemd/system/dromex-backup.timer.d
printf '[Timer]\nOnCalendar=\nOnCalendar=*-*-* *:*:00\nAccuracySec=1s\n' | sudo tee /etc/systemd/system/dromex-backup.timer.d/rehearsal.conf > /dev/null
sudo systemctl daemon-reload && sudo systemctl restart dromex-backup.timer
for _ in $(seq 1 30); do [ "$(newest)" != "$first" ] && break; sleep 5; done
[ "$(newest)" != "$first" ] || fail "no backup came by itself"
sudo rm -r /etc/systemd/system/dromex-backup.timer.d
sudo systemctl daemon-reload && sudo systemctl restart dromex-backup.timer
sudo systemctl start dromex-nightly.service || fail "the nightly test did not work"
sudo grep -qx 'testResult=good' $BACKUPS/status.txt || fail "the test was not good"

begin "A backup that is damaged is found"
good="$(newest)"
sudo cp -p "$BACKUPS/$good" "$OUT/good.backup"
printf 'made-up damage in the middle' | sudo dd of="$BACKUPS/$good" bs=1 seek=5000 conv=notrunc status=none
if attempt test-backup; then fail "the damaged backup passed"; fi
said "does NOT work"
sudo grep -qx 'testResult=failed' $BACKUPS/status.txt || fail "the laptop would not hear of it"
if echo yes | sudo dromex restore "$BACKUPS/$good" > "$OUT/said.log" 2>&1; then fail "the damaged backup was put back"; fi
said "Nothing was changed"
expect 200 "https://$OWNER/ready"
sudo cp -p "$OUT/good.backup" "$BACKUPS/$good"
works test-backup

begin "The laptop can read the backups, and nothing else"
ssh-keygen -q -t ed25519 -N '' -C dromex-laptop -f "$OUT/laptop"
echo 'ssh-rsa AAAA' | sudo dromex laptop > "$OUT/said.log" 2>&1 && fail "another key was taken"
sudo dromex laptop < "$OUT/laptop.pub" > "$OUT/said.log" 2>&1 || fail "$(tail -n 3 "$OUT/said.log")"
ssh-keyscan -t ed25519 127.0.0.1 2> /dev/null > "$OUT/known"
# The same words as in DROMEX-Backups.ps1.
AS_LAPTOP=(-q -F none -o BatchMode=yes -o StrictHostKeyChecking=yes -o IdentitiesOnly=yes -o ConnectTimeout=20 -o "UserKnownHostsFile=$OUT/known" -i "$OUT/laptop")
fetch() { printf '%s\n' "$@" | sftp "${AS_LAPTOP[@]}" -b - dromex-copies@127.0.0.1 > "$OUT/sftp.log" 2>&1; }
mkdir -p "$OUT/on-laptop"
fetch "get status.txt $OUT/on-laptop/status.txt" "get $(newest) $OUT/on-laptop/" || fail "the laptop cannot fetch: $(tail -n 3 "$OUT/sftp.log")"
[ "$(sha256sum < "$OUT/on-laptop/$(newest)" | cut -d ' ' -f 1)" = "$(sed -n 's/^sha256=//p' "$OUT/on-laptop/status.txt")" ] || fail "it arrived damaged"
for forbidden in "put $OUT/known new.txt" "rm $(newest)" "rename $(newest) other" "mkdir other" "chmod 777 status.txt" "get /etc/passwd $OUT/passwd" "ls /etc" "ls ../../secrets"; do
  if fetch "$forbidden"; then fail "the laptop's key can do this: ${forbidden%% *}"; fi
done
if ssh "${AS_LAPTOP[@]}" dromex-copies@127.0.0.1 id 2> /dev/null | grep -q uid=; then fail "the laptop's key opens a command line"; fi
(timeout 6 ssh "${AS_LAPTOP[@]}" -N -L 15432:127.0.0.1:22 dromex-copies@127.0.0.1 > /dev/null 2>&1 || true) &
sleep 3
if timeout 2 bash -c 'read -r line < /dev/tcp/127.0.0.1/15432 && [[ "$line" == SSH-* ]]' 2> /dev/null; then fail "the laptop's key opens a way in"; fi
wait

begin "The paper"
at_screen "dromex paper" 'Press Enter' '' || fail "the paper was not shown"
tr -d '\r' < "$OUT/said.log" | grep -oE '^ +([0-9a-z]{4} )+[0-9a-z]{4}$' | sed 's/^ *//' > "$OUT/paper.txt"
[ "$(wc -l < "$OUT/paper.txt")" = 2 ] || fail "there are not two secrets for the paper"
first_secret="$(sed -n 1p "$OUT/paper.txt")"
second_secret="$(sed -n 2p "$OUT/paper.txt")"
if at_screen "dromex paper check" "$PAPER_1" "$second_secret"; then fail "a wrong paper is taken"; fi
at_screen "dromex paper check" "$PAPER_1" "$first_secret" "$PAPER_2" "$second_secret" || fail "the right paper is refused"
if sudo dromex paper < /dev/null > "$OUT/said.log" 2>&1; then fail "the paper is shown without a screen"; fi

begin "Everything is well"
works status
said "Everything is well"

begin "Made-up records from a backup of the phone"
phone_password="$(node apps/api/tests/e2e-support/made-up-backup.ts "$OUT/made-up.dromexbackup")"
at_screen "dromex records check $OUT/made-up.dromexbackup" "$BACKUP_PASSWORD" "$phone_password" || fail "the check did not work: $(last_words)"
said "Nothing was saved"
[ "$(sql 'SELECT count(*) FROM business.loads')" = 0 ] || fail "the check saved something"
if at_screen "dromex records bring-in $OUT/made-up.dromexbackup" "$BACKUP_PASSWORD" "a wrong made-up password"; then fail "a wrong password was taken"; fi
at_screen "dromex records bring-in $OUT/made-up.dromexbackup" "$BACKUP_PASSWORD" "$phone_password" || fail "the records did not come in: $(last_words)"
said "The records are on the server"
loads="$(sql 'SELECT count(*) FROM business.loads')"
[ "$loads" -gt 100 ] || fail "there are only $loads loads"
new_password="made-up take-out password"
at_screen "dromex records take-out $OUT/out.dromexbackup" 'Password for the new backup' "$new_password" 'The same password again' "$new_password" || fail "the records could not be taken out: $(last_words)"
[ "$(stat -c '%a %u' "$OUT/out.dromexbackup")" = "600 $(id -u)" ] || fail "the file belongs to somebody else"
if sudo dromex records take-out "$OUT/out.dromexbackup" > "$OUT/said.log" 2>&1; then fail "it wrote over a file"; fi
# The made-up company has no logo, so it gets one: the backups must hold it.
logo="$(printf 'a made-up logo' | sha256sum | cut -d ' ' -f 1).png"
printf 'a made-up logo' | sudo tee "/var/lib/dromex/logos/$logo" > /dev/null
works backup
size="$(sudo stat -c %s "$BACKUPS/$(newest)")"
echo "::notice title=Server life::$loads made-up loads; the backup has $((size / 1000)) KB"

begin "An update with the same tables"
works update 1.0.1
said "DROMEX runs with version 1.0.1"
expect 200 "https://$OWNER/ready"
[ "$(sql 'SELECT count(*) FROM business.loads')" = "$loads" ] || fail "records are missing"
works update 1.0.1
said "already here"

begin "Updates that cannot be fetched change nothing"
for version in 1.0.9 3.0.0 "../1" ""; do
  if attempt update "$version"; then fail "it took version $version"; fi
done
grep -qx DROMEX_VERSION=1.0.1 /opt/dromex/current/release.env || fail "another version is there"
expect 200 "https://$OWNER/ready"

begin "An update with a new table, and the way back"
works update 1.1.0
[ "$(sql "SELECT to_regclass('public.dromex_rehearsal_one') IS NOT NULL")" = t ] || fail "the new table is not there"
[ "$(sql 'SELECT count(*) FROM business.loads')" = "$loads" ] || fail "records are missing"
echo yes | sudo dromex go-back > "$OUT/said.log" 2>&1 || fail "$(last_words)"
said "taken away"
said "DROMEX runs with version 1.0.1"
[ "$(sql "SELECT to_regclass('public.dromex_rehearsal_one') IS NULL")" = t ] || fail "the new table is still there"
[ "$(sql 'SELECT count(*) FROM business.loads')" = "$loads" ] || fail "records are missing"
expect 200 "https://$OWNER/ready"

begin "An update that does not work puts everything back by itself"
works update 1.1.0
if attempt update 1.2.0; then fail "the broken version was kept"; fi
said "Version 1.1.0 runs again, with everything that was entered"
expect 200 "https://$OWNER/ready"
[ "$(sql "SELECT to_regclass('public.dromex_rehearsal_two') IS NULL AND to_regclass('public.dromex_rehearsal_one') IS NOT NULL")" = t ] || fail "the tables are not those of 1.1.0"
[ "$(sql 'SELECT count(*) FROM business.loads')" = "$loads" ] || fail "records are missing"

begin "The server starts again by itself after a restart"
sudo systemctl restart docker
for _ in $(seq 1 60); do [ "$(visit --output /dev/null --write-out '%{http_code}' "https://$OWNER/ready" || true)" = 200 ] && break; sleep 2; done
expect 200 "https://$OWNER/ready"

begin "Everything is deleted, and comes back from the laptop's copy"
works backup
fetch "get status.txt $OUT/on-laptop/status.txt" "get $(newest) $OUT/on-laptop/" || fail "the laptop cannot fetch"
from_laptop="$OUT/on-laptop/$(newest)"
before="$(sql "SELECT md5(string_agg(t::text, '' ORDER BY id)) FROM business.loads t")"
in_file() { sudo sha256sum "/etc/dromex/secrets/$1" | cut -d ' ' -f 1; }
old_auth="$(in_file auth-secrets)" old_backup="$(in_file backup-password)" old_database="$(in_file database-server-password)"
# The whole server is gone.
sudo docker compose --file /opt/dromex/current/compose.yaml --env-file /opt/dromex/current/release.env --env-file /etc/dromex/settings down --volumes > "$OUT/down.log" 2>&1 || fail "$(tail -n 3 "$OUT/down.log")"
[ -z "$(sudo docker volume ls --quiet --filter name=dromex_)" ] || fail "something is left of the old server"
sudo systemctl disable --now dromex-backup.timer dromex-nightly.timer > /dev/null 2>&1
settings="$(cat /etc/dromex/settings)"
sudo rm -rf /opt/dromex /etc/dromex /var/lib/dromex /usr/local/bin/dromex /etc/systemd/system/dromex-*
started=$SECONDS
sudo install -d /etc/dromex
echo "$settings" | sudo tee /etc/dromex/settings > /dev/null
rm -rf "$OUT"/dromex-1.1.0 && tar -xzf "$OUT/releases/v1.1.0/dromex-1.1.0.tar.gz" -C "$OUT"
at_screen "$OUT/dromex-1.1.0/dromex setup $SITE from-paper" "$PAPER_1" "$first_secret" "$PAPER_2" "$second_secret" || fail "$(last_words)"
[ "$(in_file auth-secrets) $(in_file backup-password)" = "$old_auth $old_backup" ] || fail "the two secrets of the paper are other ones now"
[ "$(in_file database-server-password)" != "$old_database" ] || fail "the passwords of the database are not new"
[ "$(sql 'SELECT count(*) FROM business.loads')" = 0 ] || fail "the new server is not empty"
echo yes | sudo dromex restore "$from_laptop" > "$OUT/said.log" 2>&1 || fail "$(last_words)"
said "DROMEX is again as it was on"
echo "::notice title=Server life::Everything deleted and back in $((SECONDS - started)) seconds"
[ "$(sql "SELECT md5(string_agg(t::text, '' ORDER BY id)) FROM business.loads t")" = "$before" ] || fail "the loads are not the same"
[ "$(sudo cat "/var/lib/dromex/logos/$logo")" = 'a made-up logo' ] || fail "the logo is not back"
expect 200 "https://$OWNER/ready"
works test-backup

begin "No secret can be seen anywhere"
secrets >> "$OUT/look-for.txt"
sudo cat /var/log/dromex.log > "$OUT/dromex.log"
for part in front-door server database; do
  sudo docker logs dromex-$part-1 > "$OUT/$part.log" 2>&1
  sudo docker inspect dromex-$part-1 > "$OUT/$part-settings.log"
done
sudo journalctl --no-pager --unit 'dromex-*' > "$OUT/journal.log"
sudo cat $BACKUPS/status.txt /etc/dromex/settings > "$OUT/reports.log"
[ "$(wc -l < "$OUT/look-for.txt")" = 12 ] || fail "the list of secrets is not complete"
for file in "$OUT"/dromex.log "$OUT"/front-door*.log "$OUT"/server*.log "$OUT"/database*.log "$OUT"/journal.log "$OUT"/reports.log "$OUT"/setup.log; do
  if grep -qFf "$OUT/look-for.txt" "$file"; then fail "a secret can be read in $(basename "$file")"; fi
done
sudo rm -f "$OUT"/look-for.txt "$OUT"/paper.txt "$OUT"/screen.log "$OUT"/said.log
[ -z "$mistakes" ] || fail "everything ran, but some checks before this one failed"
echo "::notice title=Server life::All steps of the rehearsal worked."
