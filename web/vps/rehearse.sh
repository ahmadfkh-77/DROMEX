#!/usr/bin/env bash
# Plays the whole life of the server on a fresh Ubuntu 24.04 at GitHub: install,
# backups, the laptop's key, an update, a failed update, the way back, made-up
# records, the Owner who loses everything, and everything deleted and restored,
# with a phone and a laptop that send back what the server lost
# (DEC-720, DEC-721, DEC-727, DEC-734).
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
DATABASE_IMAGE=postgres:18.7-trixie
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
# What it said last, without the secrets of the paper, the keys and the codes.
last_words() { tr -d '\r' < "$OUT/said.log" | grep -avE '(^|[^0-9A-Za-z])([0-9A-Za-z]{4}[ -]){3}' | tail -n 8 || echo '(a sentence that is not shown here, because it looks like a secret)'; }
# With a person at the screen: at_screen <command> [<question> <answer>]...
# Every answer is typed only when its question is on the screen. The answer CODE
# is what the authenticator app shows, with the key that was last on the screen.
at_screen() {
  local command="$1" seen=0 answer; shift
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
    answer="$2"
    if [ "$answer" = CODE ]; then answer="$(code_now "$(shown "$A_KEY" | tail -n 1 | tr -d ' ')")"; fi
    printf '%s\n' "$answer"
    shift 2
  done | { code=0; sudo script --quiet --return --flush --command "$command" "$OUT/screen.log" > "$OUT/said.log" 2>&1 || code=$?; touch "$OUT/ended"; exit $code; }
}
BACKUP_PASSWORD='Password of the backup (not shown)'
PAPER_1='Password of the backups, from the paper'
PAPER_2='Secret of the server, from the paper'
sql() { sudo docker exec --user postgres dromex-database-1 psql -XqAt -d "${2:-dromex}" -c "$1"; }
visit() { curl --silent --insecure --max-time 20 --resolve "$OWNER:443:127.0.0.1" --resolve "$APP:443:127.0.0.1" "$@"; }

# The made-up Owner: what they type, their authenticator app, and their browser.
NAME=river-lamp-47@synthetic.invalid
FIRST='a made-up first passphrase'
SECOND='a made-up second passphrase'
A_KEY='([A-Z2-7]{4} ){4,}[A-Z2-7]{1,4}'
A_CODE='[0-9A-Z]{4}(-[0-9A-Z]{4}){5}'
shown() { tr -d '\r' < "$OUT/screen.log" | grep -aoE -- "$1" || true; }
code_now() { node apps/api/tests/e2e-support/code-now.ts "$OUT/app.json" "${1:-}"; }
# owner_types <action> [<question> <answer>]... What was shown is a secret from then on.
owner_types() {
  local action="$1" worked=0; shift
  at_screen "dromex owner $action" "$@" || worked=$?
  { shown "$A_KEY"; shown "$A_KEY" | tr -d ' '; shown "$A_CODE"; } >> "$OUT/look-for.txt"
  if grep -qaF -e "$FIRST" -e "$SECOND" "$OUT/screen.log"; then fail "a password was on the screen"; fi
  if grep -qa otpauth "$OUT/screen.log"; then fail "the long address of the key was on the screen"; fi
  return $worked
}
# post <path> <JSON>. The answer is in answer.json. After too many tries it waits a minute, once.
post() {
  local try got=""
  for try in 1 2; do
    got="$(visit --cookie "$OUT/cookies.txt" --cookie-jar "$OUT/cookies.txt" --output "$OUT/answer.json" --write-out '%{http_code}' \
      --header "origin: https://$OWNER" --header 'content-type: application/json' --data "$2" "https://$OWNER$1")"
    if [ "$got" != 429 ] || [ "$try" = 2 ]; then break; fi
    sleep 61
  done
  echo "$got"
}
password_step() { rm -f "$OUT/cookies.txt"; post /api/auth/sign-in/email "{\"email\":\"$NAME\",\"password\":\"$1\"}"; }
# Both print 200 when it works.
sign_in() {
  local got; got="$(password_step "$1")"
  if [ "$got" = 200 ]; then got="$(post /api/auth/two-factor/verify-totp "{\"code\":\"$(code_now)\"}")"; fi
  echo "$got"
}
still_in() { visit --cookie "$OUT/cookies.txt" --output /dev/null --write-out '%{http_code}' "https://$OWNER/api/session"; }
newest() { sudo sed -n 's/^newest=//p' $BACKUPS/status.txt; }

begin "The scripts have no known mistake"
# SC2024: the files that sudo's words go into are ours, on purpose.
found="$(shellcheck --format=gcc --severity=warning --exclude=SC2024 vps/dromex vps/make-release.sh vps/try-release.sh vps/rehearse.sh docker/rehearse-server-package.sh 2>&1 || true)"
if [ -n "$found" ]; then later "$found"; fi

begin "Build three versions"
docker build --quiet --file apps/api/Dockerfile --tag dromex-server:1.0.0 . > /dev/null
docker build --quiet --file apps/web/Dockerfile --target front-door --tag dromex-front-door:1.0.0 . > /dev/null
docker pull --quiet "$DATABASE_IMAGE" > /dev/null
# 1.0.0 is what the Owner gets. 1.0.1 is the same with another label.
# 1.1.0 has one table more and works. 1.2.0 has another one, and a server that does not start.
docker build --quiet --tag dromex-server:1.0.1 - > /dev/null <<'DOCKERFILE'
FROM dromex-server:1.0.0
LABEL rehearsal=1.0.1
DOCKERFILE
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
with_table 1.1.0 1.0.1 0098 rehearsal_one
with_table 1.2.0 1.1.0 0099 rehearsal_two "sed -i '1i throw new Error(\"made-up mistake\");' apps/api/src/server.ts"
for version in 1.0.0 1.0.1 1.1.0 1.2.0; do
  mkdir -p "$OUT/releases/v$version"
  bash vps/make-release.sh "$version" "dromex-server:$version" dromex-front-door:1.0.0 "$DATABASE_IMAGE" "$OUT/releases/v$version" > /dev/null
done
mkdir -p "$OUT/releases/v1.0.9"
head -c 5000 "$OUT/releases/v1.0.1/dromex-1.0.1.tar.gz" > "$OUT/releases/v1.0.9/dromex-1.0.9.tar.gz"
# What the Owner is told together with a new version.
fingerprint() { sha256sum "$OUT/releases/v$1/dromex-$1.tar.gz" | cut -d ' ' -f 1; }

begin "Install"
tar -xzf "$OUT/releases/v1.0.0/dromex-1.0.0.tar.gz" -C "$OUT"
# A program of GitHub's machine may already use the two ports. Its name is told, and it is ended.
on_ports() { sudo ss -Hltnp '( sport = :80 or sport = :443 )'; }
sudo systemctl stop apache2 nginx 2> /dev/null || true
if [ -n "$(on_ports)" ]; then
  tell notice "Already on the ports of this machine: $(on_ports)"
  on_ports | grep -oE 'pid=[0-9]+' | cut -d = -f 2 | sort -u | xargs --no-run-if-empty sudo kill || true
  sleep 3
fi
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
{ secrets; echo "$FIRST"; echo "$SECOND"; } > "$OUT/look-for.txt"

begin "The status says what is still missing, and nothing about itself"
if attempt status; then fail "everything is called well, before the paper and the laptop"; fi
said "^Paper  *NOT WELL"
said "^Laptop  *NOT WELL"
said "^Address  *https://$OWNER answers$"
said "^Daily work  *https://$APP answers$"
said "^Something needs attention.$"
if grep -q "by surprise" "$OUT/said.log"; then fail "it speaks of a surprise that is none"; fi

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
expect 404 "https://$OWNER/api/app/settings"
expect 200 "https://$APP/"
expect 401 "https://$APP/api/session"
expect 401 "https://$APP/api/app/settings"
expect 404 "https://$APP/api/owner/people"
expect 404 "https://$APP/api/auth/recovery/verify-code"
expect 404 "https://$APP/owner/devices"
expect 404 "https://$APP/assets/not-there.js"
expect 404 "https://$APP/ready"
[ "$(visit --output /dev/null --write-out '%{http_code}' --request POST --header 'content-type: application/json' --data '{}' "https://$APP/api/device/sign-in")" = 400 ] || fail "the apps do not reach their sign-in"
sharing() { visit --output /dev/null --write-out '%{http_code}' --request POST --header 'content-type: application/json' --data "$2" "https://$1/api/device/sharing/packets"; }
[ "$(sharing "$APP" '{}')" = 401 ] || fail "somebody who is not signed in on a device may share records"
[ "$(sharing "$OWNER" '{}')" = 404 ] || fail "records are shared at the address of the Owner"
[ "$(curl --silent --output /dev/null --write-out '%{http_code} %{redirect_url}' --resolve "$OWNER:80:127.0.0.1" "http://$OWNER/")" = "308 https://$OWNER/" ] || fail "http is not sent on to https"
visit "https://$OWNER/" | grep '<title>DROMEX</title>' > /dev/null || fail "that is not the dashboard"
program="$(visit "https://$APP/" | grep -oE '/assets/app-[0-9a-f]{16}\.js')" || fail "that is not the daily work"
expect 200 "https://$APP$program"
expect 404 "https://$OWNER$program"

begin "Every answer carries the protections (gate B16)"
for address in "https://$OWNER/" "https://$OWNER/api/session" "https://$APP/api/device/sign-in" "https://$APP/"; do
  visit --output /dev/null --dump-header "$OUT/headers.txt" "$address"
  for header in 'strict-transport-security: max-age=31536000' 'x-content-type-options: nosniff' 'x-frame-options: DENY' 'referrer-policy: no-referrer' "content-security-policy: default-src 'none'" 'permissions-policy: camera=()' 'cross-origin-opener-policy: same-origin'; do
    grep -qi "^$header" "$OUT/headers.txt" || fail "$address does not send $header"
  done
  if grep -qiE '^(server|via|x-powered-by):' "$OUT/headers.txt"; then fail "$address says what it is made of"; fi
done
for address in "https://$OWNER/api/session" "https://$APP/api/session" "https://$APP/api/app/settings"; do
  visit --output /dev/null --dump-header - "$address" | grep -i '^cache-control: .*no-store' > /dev/null || fail "an answer with a person's details may be kept: $address"
done

begin "The pages work under these protections, in a real browser"
(cd apps/web && DROMEX_FRONT_DOOR_ADDRESS="$OWNER" npx playwright test -c playwright.front-door.config.ts) > "$OUT/pages.log" 2>&1 || later "a page does not work: $(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$OUT/pages.log" | grep -vE '^ *(\[[0-9]+/[0-9]+\].*)?$' | head -n 40)"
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
# Five wrong tries of the stranger and one of the neighbour.
tries="$(sed -nE 's/^Wrong sign-ins  ([0-9]+) in the last 24 hours$/\1/p' "$OUT/said.log")"
[ "${tries:-0}" -ge 6 ] || fail "it does not know of the six wrong sign-ins: ${tries:-none}"
# In the place where this command looks first, only here.
waiting() { printf '#!/bin/sh\necho "%s/noble 5:99 amd64 [upgradable from: 5:1]"\n' "$1" | sudo tee /usr/local/sbin/apt > /dev/null && sudo chmod 755 /usr/local/sbin/apt; }
waiting docker-ce
works status
said "^Docker          an update is waiting$"
said "Everything is well"
waiting something-else
works status
if grep -q '^Docker' "$OUT/said.log"; then fail "it speaks of an update for Docker that does not exist"; fi
sudo rm /usr/local/sbin/apt

begin "The commands for the Owner need a person at the screen"
for action in create new-authenticator lost-everything finish stop skip-wait; do
  if attempt owner $action; then fail "owner $action did something without a screen"; fi
  said "This works only at a screen, with a person in front of it. Nothing was changed."
done
if attempt owner; then fail "owner without an action did something"; fi
said "Possible are: owner create"
if attempt owner create made-up-word; then fail "a word after owner create was taken"; fi
if grep -q made-up-word "$OUT/said.log"; then fail "it showed a word that could be a password"; fi
[ "$(sql 'SELECT count(*) FROM dromex_principal')" = 0 ] || fail "there is an account"

begin "The Owner account is made at the screen"
DRAFT=('Your name: ' 'Example Owner' 'nobody can guess: ' "$NAME" 'Your password' "$FIRST" 'The same password again' "$FIRST")
KEY=('the app shows now: ' CODE)
CODES=('type TWO DEVICES ENROLLED: ' 'TWO DEVICES ENROLLED' 'type CODES RECORDED: ' 'CODES RECORDED')
if owner_types create "${DRAFT[@]}" "${KEY[@]}" 'type TWO DEVICES ENROLLED: ' yes 'exactly these words' yes 'exactly these words' yes; then fail "it went on without two devices"; fi
said "There is no Owner account yet"
[ "$(sign_in "$FIRST")" != 200 ] || fail "half an account can sign in"
owner_types create "${DRAFT[@]}" "${KEY[@]}" "${CODES[@]}" || fail "the account was not made: $(last_words)"
said "Done. Your Owner account is ready."
said "Then sign in at https://$OWNER"
[ "$(shown "$A_CODE" | sort -u | wc -l)" = 10 ] || fail "there are not ten recovery codes"
got="$(sign_in "$FIRST")"
[ "$got $(still_in)" = "200 200" ] || fail "the Owner cannot sign in: $got"
if owner_types create; then fail "a second Owner was made"; fi
said "There is already an Owner account. Nothing was changed."

begin "The same Owner signs in on a phone"
# As the phone app does it: the name and the password, one code, then the key of this phone.
phone() { visit --output "$OUT/phone.json" --write-out '%{http_code}' --request POST --header 'content-type: application/json' "${@:3}" --data "$2" "https://$APP/api/device/$1"; }
of_phone() { jq -r ".$1 // empty" "$OUT/phone.json"; }
got="$(phone sign-in "{\"name\":\"$NAME\",\"password\":\"$SECOND\"}")"
[ "$got $(of_phone error)" = "401 invalid_credentials" ] || fail "a wrong password on a phone got $got $(of_phone error)"
# phone_shares <answer>: signs in, asks to share, which gets this answer, and signs out.
phone_shares() {
  got="$(phone sign-in "{\"name\":\"$NAME\",\"password\":\"$FIRST\"}")"
  [ "$got" = 200 ] || fail "the name and password that work on the website are refused on a phone: $got $(of_phone error)"
  got="$(phone sign-in/code "{\"signIn\":\"$(of_phone signIn)\",\"code\":\"$(code_now)\",\"device\":{\"name\":\"Made-up phone\",\"platform\":\"android\",\"heldBy\":null,\"hasRecords\":false}}")"
  [ "$got" = 201 ] || fail "the code is refused on a phone: $got $(of_phone error)"
  key_of_phone="$(of_phone credential)"
  echo "$key_of_phone" >> "$OUT/look-for.txt"
  got="$(phone sharing/join '{}' --header "authorization: Device $key_of_phone") $(of_phone error)"
  [ "$got" = "$1" ] || fail "a phone that is signed in asks to share and gets: $got"
  got="$(phone sign-out "{\"credential\":\"$key_of_phone\"}")"
  [ "$got" = 200 ] || fail "a phone cannot sign out: $got $(of_phone error)"
  [ "$(phone sharing/join '{}' --header "authorization: Device $key_of_phone")" = 401 ] || fail "a phone that signed out can still share"
  rm -f "$OUT/phone.json"
}
# There are no records yet, so there is nothing to share.
phone_shares "409 no_records"

begin "The daily work in a real browser, on the real server"
echo "127.0.0.1 $OWNER $APP" | sudo tee -a /etc/hosts > /dev/null
works backup
empty="$BACKUPS/$(newest)"
# The tries of the sign-in above are over after a minute.
sleep 61
(cd app-site && DROMEX_SITE_ADDRESS="$APP" DROMEX_SITE_OWNER="$NAME" DROMEX_SITE_PASSWORD="$FIRST" DROMEX_SITE_AUTHENTICATOR="$OUT/app.json" DROMEX_PLAYWRIGHT_CHANNEL=chrome npx playwright test) > "$OUT/site.log" 2>&1 \
  || fail "a day of work does not go well: $(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$OUT/site.log" | grep -vE '^ *(ok|✓) ' | head -n 60)"
days="$(sed -nE 's/^ *([0-9]+) passed.*/\1/p' "$OUT/site.log")"
[ "${days:-0}" -ge 16 ] || fail "only ${days:-0} tests of the daily work passed"
got="$(sql "SELECT (SELECT count(*) FROM business.loads) || ' ' || (SELECT count(*) FROM business.customers WHERE name LIKE 'Made-up Roads%') || ' ' || (SELECT count(*) FROM business.quarry_purchases)")"
[ "$got" = "1 1 2" ] || fail "the work of the day is not on the server: $got"
[ "$(sudo ls /var/lib/dromex/logos | wc -l)" = 1 ] || fail "the logo is not on the server"
echo "::notice title=Server life::$days tests of the daily work passed on the real server"
# And all of it can be taken back, for the records that come next.
echo yes | sudo dromex restore "$empty" > "$OUT/said.log" 2>&1 || fail "$(last_words)"
[ "$(sql 'SELECT count(*) FROM business.loads')" = 0 ] || fail "the work of the day is still there"
[ "$(sign_in "$FIRST")" = 200 ] || fail "the Owner cannot sign in after it"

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
phone_shares "200 "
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

begin "A version without its fingerprint, or with a wrong one, is not taken"
if attempt update 1.0.1; then fail "it took a version without a fingerprint"; fi
said "The fingerprint of version 1.0.1 is missing"
if attempt update 1.0.1 "$(fingerprint 1.1.0)"; then fail "it took a version with the fingerprint of another one"; fi
said "The file of version 1.0.1 does not have this fingerprint"
grep -qx DROMEX_VERSION=1.0.0 /opt/dromex/current/release.env || fail "another version is there"
if [ -e /opt/dromex/releases/1.0.1 ]; then fail "the refused version stayed on the server"; fi
expect 200 "https://$OWNER/ready"

begin "An update with the same tables"
works update 1.0.1 "$(fingerprint 1.0.1)"
said "DROMEX runs with version 1.0.1"
expect 200 "https://$OWNER/ready"
[ "$(sql 'SELECT count(*) FROM business.loads')" = "$loads" ] || fail "records are missing"
works update 1.0.1
said "already here"
[ "$(still_in)" = 200 ] || fail "an update signs the Owner out"

begin "The Owner loses the authenticator and the papers"
owner_types new-authenticator 'whole sign-in name: ' "$NAME" 'Your password' "$FIRST" 'or NO AUTHENTICATOR AVAILABLE: ' 'NO AUTHENTICATOR AVAILABLE' 'To see it, type SHOW ONE CODE: ' 'SHOW ONE CODE' || fail "there was no code: $(last_words)"
said "Now open https://$OWNER and choose"
one_code="$(shown "$A_CODE" | tail -n 1)"
got="$(password_step "$FIRST")"
got="$got $(post /api/auth/recovery/verify-code "{\"code\":\"$one_code\"}")"
got="$got $(post /api/auth/recovery/authenticator/start "{\"password\":\"$FIRST\"}")"
new_key="$(jq -r '.manualEntrySecret // ""' "$OUT/answer.json")"
printf '%s\n' "${new_key:-no key}" "$(tr -d - <<< "${new_key:-no key}")" >> "$OUT/look-for.txt"
got="$got $(post /api/auth/recovery/authenticator/verify "{\"code\":\"$(code_now "$(tr -d - <<< "$new_key")")\"}")"
jq -r '.recoveryCodes // [] | .[]' "$OUT/answer.json" > "$OUT/new-codes.txt"
cat "$OUT/new-codes.txt" >> "$OUT/look-for.txt"
[ "$got $(wc -l < "$OUT/new-codes.txt")" = "200 200 200 200 10" ] || fail "the website did not take the code: $got"
[ "$(sign_in "$FIRST")" = 200 ] || fail "the new authenticator does not work"

begin "The Owner loses everything"
START=('whole sign-in name: ' "$NAME" 'type START OWNER RECOVERY: ' 'START OWNER RECOVERY' 'A number for this event' 'INC-20000101-01')
owner_types lost-everything "${START[@]}" || fail "it did not begin: $(last_words)"
said "Your account has not changed yet"
said "You can finish it after .* UTC, with: sudo dromex owner finish"
[ "$(still_in)" = 200 ] || fail "the Owner was signed out too early"
if owner_types finish; then fail "it was finished before 24 hours"; fi
said "The 24 hours are not over yet"
owner_types stop 'whole sign-in name: ' "$NAME" 'type CANCEL OWNER RECOVERY: ' 'CANCEL OWNER RECOVERY' || fail "it cannot be stopped: $(last_words)"
if owner_types finish; then fail "it was finished although it was stopped"; fi
said "There is nothing to finish"
owner_types skip-wait 'whole sign-in name: ' "$NAME" 'type SKIP THE 24 HOUR WAIT: ' 'SKIP THE 24 HOUR WAIT' || fail "the wait cannot be skipped: $(last_words)"
owner_types finish 'whole sign-in name: ' "$NAME" 'type REPLACE OWNER LOGIN: ' 'REPLACE OWNER LOGIN' 'Your new password' "$SECOND" 'The same password again' "$SECOND" "${KEY[@]}" "${CODES[@]}" || fail "it was not finished: $(last_words)"
said "The new password is saved. Everybody who used your account is signed out."
said "Done. Your new authenticator works."
[ "$(still_in)" = 401 ] || fail "the old sign-in still works"
[ "$(sign_in "$FIRST")" = 401 ] || fail "the old password still works"
[ "$(sign_in "$SECOND")" = 200 ] || fail "the new password does not work"

begin "Updates that cannot be fetched change nothing"
for version in 1.0.9 3.0.0 "../1" ""; do
  if attempt update "$version" "$(fingerprint 1.0.1)"; then fail "it took version $version"; fi
done
grep -qx DROMEX_VERSION=1.0.1 /opt/dromex/current/release.env || fail "another version is there"
expect 200 "https://$OWNER/ready"

begin "An update with a new table, and the way back"
sql "INSERT INTO \"user\" (id, name, email, \"emailVerified\") VALUES ('made-up-rami', 'Made-up Rami', 'rami@synthetic.invalid', true);
  INSERT INTO dromex_principal (user_id, status) VALUES ('made-up-rami', 'active');
  INSERT INTO dromex_person (sign_in_name, user_id, created_by_user_id, completed_at) SELECT 'rami', 'made-up-rami', user_id, now() FROM dromex_principal WHERE is_owner;"
works update 1.1.0 "$(fingerprint 1.1.0)"
[ "$(still_in)" = 200 ] || fail "an update signs the Owner out"
sql "UPDATE dromex_principal SET status = 'disabled' WHERE user_id = 'made-up-rami'"
[ "$(sql "SELECT to_regclass('public.dromex_rehearsal_one') IS NOT NULL")" = t ] || fail "the new table is not there"
[ "$(sql 'SELECT count(*) FROM business.loads')" = "$loads" ] || fail "records are missing"
echo yes | sudo dromex go-back > "$OUT/said.log" 2>&1 || fail "$(last_words)"
said "taken away"
said "DROMEX runs with version 1.0.1"
said "Everybody is signed out, on every phone and computer."
said "  Made-up Rami     was removed"
[ "$(still_in)" = 401 ] || fail "with the old backup the old sign-in came back"
[ "$(sign_in "$SECOND")" = 200 ] || fail "the Owner cannot sign in with the backup"
[ "$(sql "SELECT to_regclass('public.dromex_rehearsal_one') IS NULL")" = t ] || fail "the new table is still there"
[ "$(sql 'SELECT count(*) FROM business.loads')" = "$loads" ] || fail "records are missing"
expect 200 "https://$OWNER/ready"

begin "An update that does not work puts everything back by itself"
# This one was already looked at, and is still on the server.
works update 1.1.0
if attempt update 1.2.0 "$(fingerprint 1.2.0)"; then fail "the broken version was kept"; fi
said "Version 1.1.0 runs again, with everything that was entered"
[ "$(still_in)" = 200 ] || fail "an update that did not work signs the Owner out"
expect 200 "https://$OWNER/ready"
[ "$(sql "SELECT to_regclass('public.dromex_rehearsal_two') IS NULL AND to_regclass('public.dromex_rehearsal_one') IS NOT NULL")" = t ] || fail "the tables are not those of 1.1.0"
[ "$(sql 'SELECT count(*) FROM business.loads')" = "$loads" ] || fail "records are missing"

begin "The server starts again by itself after a restart"
sudo systemctl restart docker
for _ in $(seq 1 60); do [ "$(visit --output /dev/null --write-out '%{http_code}' "https://$OWNER/ready" || true)" = 200 ] && break; sleep 2; done
expect 200 "https://$OWNER/ready"

begin "A phone and a laptop share with the server"
# With the app's own code. on_device <phone or laptop> <what it must say> <step> [<value>]
on_device() {
  local try got="" value="${4:-}"
  for try in 1 2; do
    if [ "$3" = sign-in ]; then value="$(code_now)"; fi
    got="$(NODE_NO_WARNINGS=1 NODE_TLS_REJECT_UNAUTHORIZED=0 DROMEX_OWNER_NAME="$NAME" DROMEX_OWNER_PASSWORD="$SECOND" \
      node apps/api/tests/e2e-support/device-that-shares.ts "$OUT/devices/$1" "https://$APP" "$3" "$value" 2>&1)" || fail "the $1 stopped at $3: $(head -n 12 <<< "$got")"
    if [ "$got" != too_many_requests ] || [ "$try" = 2 ]; then break; fi
    sleep 61
  done
  jq -r '.key // empty' "$OUT/devices/$1/account.json" >> "$OUT/look-for.txt" 2> /dev/null || true
  [ "$got" = "$2" ] || fail "the $1 must say after $3: $2. It says: $got"
}
numbered() { sql "SELECT string_agg(load_number || ' of ' || round(direct_quantity::numeric), ', ' ORDER BY load_number) FROM business.loads WHERE load_number IS NOT NULL"; }
for one in laptop phone; do
  on_device $one in sign-in
  on_device $one "all sent" take
done
[ -z "$(numbered)" ] || fail "there are loads with a number already: $(numbered)"

begin "Everything is deleted, and comes back from the laptop's copy"
works backup
fetch "get status.txt $OUT/on-laptop/status.txt" "get $(newest) $OUT/on-laptop/" || fail "the laptop cannot fetch"
from_laptop="$OUT/on-laptop/$(newest)"
before="$(sql "SELECT md5(string_agg(t::text, '' ORDER BY id)) FROM business.loads t")"
in_file() { sudo sha256sum "/etc/dromex/secrets/$1" | cut -d ' ' -f 1; }
old_auth="$(in_file auth-secrets)" old_backup="$(in_file backup-password)" old_database="$(in_file database-server-password)"
# Two loads that no backup holds. The phone does not hear of the second one any more.
on_device phone made load 11
on_device phone "all sent" share
on_device laptop made load 12
on_device laptop "all sent" share
lost="$(numbered)"
[ "$lost" = "LOAD-00001 of 11, LOAD-00002 of 12" ] || fail "the two loads are not on the server: $lost"
# The whole server is gone.
sudo docker compose --file /opt/dromex/current/compose.yaml --env-file /opt/dromex/current/release.env --env-file /etc/dromex/settings down --volumes > "$OUT/down.log" 2>&1 || fail "$(tail -n 3 "$OUT/down.log")"
[ -z "$(sudo docker volume ls --quiet --filter name=dromex_)" ] || fail "something is left of the old server"
sudo systemctl disable --now dromex-backup.timer dromex-nightly.timer > /dev/null 2>&1
settings="$(cat /etc/dromex/settings)"
sudo rm -rf /opt/dromex /etc/dromex /var/lib/dromex /usr/local/bin/dromex /etc/systemd/system/dromex-*
# On the building site the work goes on.
on_device phone made load 13
on_device phone "offline, 1 waiting, 0 refused" share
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
said "This server does not know which people you changed after that day."
said "Begin with the one where nothing waits to be sent."
[ "$(still_in)" = 401 ] || fail "with the old backup the old sign-in came back"
[ "$(sign_in "$SECOND")" = 200 ] || fail "the Owner cannot sign in with the backup"
echo "::notice title=Server life::Everything deleted and back in $((SECONDS - started)) seconds"
[ "$(sql "SELECT md5(string_agg(t::text, '' ORDER BY id)) FROM business.loads t")" = "$before" ] || fail "the loads are not the same"
[ "$(sudo cat "/var/lib/dromex/logos/$logo")" = 'a made-up logo' ] || fail "the logo is not back"
expect 200 "https://$OWNER/ready"
works test-backup

begin "The laptop and the phone send back what the server lost"
# First the one where nothing waits. A load that waits gets the next number, and
# that number can already be on a load that only the other device still has.
on_device laptop "signed_out, 0 waiting, 0 refused" share
on_device laptop in sign-in
on_device laptop "compare, 0 waiting, 0 refused" share
on_device phone "signed_out, 1 waiting, 0 refused" share
[ "$(sql "SELECT md5(string_agg(t::text, '' ORDER BY id)) FROM business.loads t")" = "$before" ] || fail "something was sent before a person compared"
on_device laptop "only here 4 (2 loads), only on the server 0 (0 loads), 0 different" compare
on_device laptop "all sent" send
[ "$(numbered)" = "$lost" ] || fail "the lost loads are not back with their numbers: $(numbered)"
on_device phone in sign-in
on_device phone "compare, 1 waiting, 0 refused" share
on_device phone "only here 1 (1 loads), only on the server 2 (1 loads), 0 different" compare
on_device phone "all sent" send
on_device laptop made load 14
on_device laptop "all sent" share
on_device phone "all sent" share
[ "$(numbered)" = "$lost, LOAD-00003 of 13, LOAD-00004 of 14" ] || fail "the loads after it have other numbers: $(numbered)"
for one in laptop phone; do on_device $one "only here 0 (0 loads), only on the server 0 (0 loads), 0 different" compare; done
echo "::notice title=Server life::The laptop and the phone sent back what the server lost: $(numbered)"

begin "Somebody enters something before the others sent back theirs"
# The wrong order: the server gives the numbers of the lost loads a second time.
echo yes | sudo dromex restore "$from_laptop" > "$OUT/said.log" 2>&1 || fail "$(last_words)"
on_device phone in sign-in
on_device phone "all sent" take
on_device phone made load 21
on_device phone made load 22
on_device phone "all sent" share
[ "$(numbered)" = "LOAD-00001 of 21, LOAD-00002 of 22" ] || fail "the numbers are not given a second time: $(numbered)"
on_device laptop in sign-in
on_device laptop "no trouble, 0 waiting, 1 refused" send
on_device laptop "asked about LOAD-00001 and LOAD-00002, all sent" another
on_device phone "all sent" share
[ "$(numbered)" = "LOAD-00001 of 21, LOAD-00002 of 22, LOAD-00003 of 13, LOAD-00004 of 14, LOAD-00005 of 11, LOAD-00006 of 12" ] || fail "not every load is there with its own number: $(numbered)"
for one in laptop phone; do on_device $one "only here 0 (0 loads), only on the server 0 (0 loads), 0 different" compare; done
echo "::notice title=Server life::Numbers that were given twice, and no load was lost: $(numbered)"

begin "No secret can be seen anywhere"
secrets >> "$OUT/look-for.txt"
sudo cat /var/log/dromex.log > "$OUT/dromex.log"
for part in front-door server database; do
  sudo docker logs dromex-$part-1 > "$OUT/$part.log" 2>&1
  sudo docker inspect dromex-$part-1 > "$OUT/$part-settings.log"
done
sudo journalctl --no-pager --unit 'dromex-*' > "$OUT/journal.log"
sudo cat $BACKUPS/status.txt /etc/dromex/settings > "$OUT/reports.log"
[ "$(secrets | wc -l)" = 6 ] || fail "the list of secrets is not complete"
if grep -q '^$' "$OUT/look-for.txt"; then fail "the list of secrets has an empty line"; fi
for file in "$OUT"/dromex.log "$OUT"/front-door*.log "$OUT"/server*.log "$OUT"/database*.log "$OUT"/journal.log "$OUT"/reports.log "$OUT"/setup.log; do
  if grep -qFf "$OUT/look-for.txt" "$file"; then fail "a secret can be read in $(basename "$file")"; fi
done
sudo rm -f "$OUT"/look-for.txt "$OUT"/paper.txt "$OUT"/screen.log "$OUT"/said.log "$OUT"/app.json "$OUT"/answer.json "$OUT"/new-codes.txt "$OUT"/cookies.txt
rm -rf "$OUT/devices"
[ -z "$mistakes" ] || fail "everything ran, but some checks before this one failed"
echo "::notice title=Server life::All steps of the rehearsal worked."
