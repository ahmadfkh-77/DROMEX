#!/usr/bin/env bash
# Builds the server's package and uses it once from start to end, the way the
# real server will: secrets made on the machine, an empty database prepared, the
# server started with its limited rights, and a stranger who guesses passwords.
#
# GitHub only (DEC-721). Everything is made up, made here, and thrown away with
# the machine. The logs are public, so no secret is ever printed: a check that
# finds one says only where.
set -euo pipefail

if [ "${GITHUB_ACTIONS:-}" != "true" ]; then
  echo "This rehearsal runs only at GitHub." >&2
  exit 2
fi
cd "$(dirname "$0")/.."

IMAGE=dromex-server:rehearsal
DATABASE_IMAGE=postgres:18.7-trixie
NET=dromex-rehearsal
FRONT_DOOR=172.30.99.2
SETTINGS="$RUNNER_TEMP/dromex"
SECRETS="$SETTINGS/secrets"
OUT="$RUNNER_TEMP/dromex-out"
WEBSITE=https://owner.example.test
mkdir -p "$OUT"
# As little as possible, for every container of ours.
LOCKED=(--read-only --cap-drop ALL --security-opt no-new-privileges)

step=""
begin() { step="$1"; echo "== $step"; }
fail() { echo "::error title=Server package::$step: $1"; exit 1; }
trap 'echo "::error title=Server package::stopped during: $step"' ERR

begin "Build the server and the website"
docker build --quiet --file apps/api/Dockerfile --tag "$IMAGE" . > /dev/null
docker build --quiet --file apps/web/Dockerfile --target dashboard --output "type=local,dest=$OUT/website" .
[ -s "$OUT/website/index.html" ] || fail "the website has no first page"
[ -z "$(find "$OUT/website" -name '*.map' -o -name '*.ts' -o -name '*.tsx')" ] || fail "the website holds source files"
grep -q '<title>DROMEX</title>' "$OUT/website/index.html" || fail "the website is not the finished one"
if grep -rqi 'development preview' "$OUT/website"; then fail "the website still calls itself a preview"; fi

begin "Only what the server needs is in the package"
docker run --rm --network none "$IMAGE" sh -c 'cd /app && find . -name package.json -path "*/node_modules/*" | sed -nE "s#.*/node_modules/((@[^/]+/)?[^/]+)/package.json#\1#p" | sort -u' > "$OUT/packages.txt"
grep -qx fastify "$OUT/packages.txt" || fail "the list of packages could not be read"
tools="$(grep -xE '(@?(vite|vitest|rolldown|esbuild|playwright|playwright-core|testcontainers|typescript|lightningcss|auth)|@(vitest|rolldown|esbuild|testcontainers|playwright)/.*)' "$OUT/packages.txt" || true)"
[ -z "$tools" ] || fail "test tools are in it: $(echo $tools)"
found="$(docker run --rm --network none "$IMAGE" sh -c 'find /app -not -path "*/node_modules/*" \( -name "*.test.ts" -o -name ".env*" -o -name tests -o -name tools \)')"
[ -z "$found" ] || fail "tests or settings are in it"
[ "$(docker image inspect --format '{{.Config.User}}' "$IMAGE")" = "10001:10001" ] || fail "it runs as the wrong user"
[ "$(docker run --rm --network none "$IMAGE" sh -c 'find /app -writable -not -type l | wc -l')" = 0 ] || fail "the server could change its own program"
size=$(( $(docker image inspect --format '{{.Size}}' "$IMAGE") / 1000000 ))
echo "::notice title=Server package::$(wc -l < "$OUT/packages.txt") packages, image of $size MB"

begin "Make the secrets"
sudo install -d -o root -g root -m 0755 "$SETTINGS"
make_secrets() {
  docker run --rm --network none "${LOCKED[@]}" --user 0:0 --cap-add CHOWN --volume "$SETTINGS:/etc/dromex" \
    "$IMAGE" node apps/api/src/setup/setup-command.ts make-secrets --secrets-folder /etc/dromex/secrets
}
make_secrets > "$OUT/make-secrets.log" 2>&1 || fail "$(head -c 300 "$OUT/make-secrets.log")"
sudo sh -c "stat -c '%a %u:%g %n' '$SECRETS' '$SECRETS'/*" | sed "s#$SETTINGS/##" > "$OUT/rights.txt"
diff - "$OUT/rights.txt" <<'RIGHTS' || fail "the files have other rights"
700 0:0 secrets
440 0:10001 secrets/auth-secrets
400 0:0 secrets/backup-password
400 0:0 secrets/database-admin-password
400 0:0 secrets/database-master-password
400 0:0 secrets/database-reader-password
440 0:10001 secrets/database-server-password
RIGHTS
before="$(sudo sh -c "cat '$SECRETS'/*" | sha256sum)"
if make_secrets >> "$OUT/make-secrets.log" 2>&1; then fail "it made the secrets a second time"; fi
[ "$before" = "$(sudo sh -c "cat '$SECRETS'/*" | sha256sum)" ] || fail "the second run changed the secrets"

# For the search at the end: the bare secrets, each on its own line.
sudo sh -c "for file in '$SECRETS'/*; do sed 's/^1://' \"\$file\"; echo; done" | grep . > "$OUT/look-for.txt"
[ "$(wc -l < "$OUT/look-for.txt")" = 6 ] || fail "there are not six secrets"
holds_a_secret() { grep -qFf "$OUT/look-for.txt" "$1"; }
head -n 1 "$OUT/look-for.txt" > "$OUT/self-test.txt"
holds_a_secret "$OUT/self-test.txt" || fail "the search for secrets does not work"
rm "$OUT/self-test.txt"

begin "Start an empty database without a door to the outside"
docker network create --internal --subnet 172.30.99.0/24 "$NET" > /dev/null
docker run -d --name dromex-database --network "$NET" --network-alias database --ip 172.30.99.4 \
  --env POSTGRES_DB=dromex --env POSTGRES_PASSWORD_FILE=/run/secrets/database-admin-password \
  --volume "$SECRETS/database-admin-password:/run/secrets/database-admin-password:ro" \
  "$DATABASE_IMAGE" > /dev/null
for _ in $(seq 1 60); do
  if docker exec dromex-database pg_isready -h 127.0.0.1 -U postgres -d dromex > /dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[ "${ready:-0}" = 1 ] || fail "the database did not start"

begin "Prepare the database, twice"
prepare() {
  docker run --rm --network "$NET" "${LOCKED[@]}" --user 0:0 --volume "$SECRETS:/run/dromex-secrets:ro" \
    "$IMAGE" node apps/api/src/setup/setup-command.ts prepare-database \
    --secrets-folder /run/dromex-secrets --database-url postgresql://postgres@database:5432/dromex
}
prepare > "$OUT/prepare-1.log" 2>&1 || fail "$(head -c 300 "$OUT/prepare-1.log")"
prepare > "$OUT/prepare-2.log" 2>&1 || fail "the second time: $(head -c 300 "$OUT/prepare-2.log")"
grep -q 'The database is ready' "$OUT/prepare-1.log" || fail "it did not say that the database is ready"
grep -q 'nothing new' "$OUT/prepare-2.log" || fail "the second run made something again"

begin "Start the server"
# The settings of the real server. The secrets are files, each its own.
server() {
  local name="$1"; shift
  docker run --name "$name" --network "$NET" "${LOCKED[@]}" \
    --env DROMEX_ENVIRONMENT=production --env DROMEX_AUTH_BASE_URL="$WEBSITE" --env DROMEX_AUTH_TRUSTED_ORIGINS="$WEBSITE" \
    --env DROMEX_APP_ORIGIN=https://app.example.test --env DROMEX_LOGO_FOLDER=/logos \
    --env DROMEX_AUTH_SECRETS_FILE=/run/secrets/auth-secrets --volume "$SECRETS/auth-secrets:/run/secrets/auth-secrets:ro" \
    --env DATABASE_PASSWORD_FILE=/run/secrets/database-password "$@"
}
AS_SERVER=(--env DATABASE_URL=postgresql://dromex_server@database:5432/dromex --volume "$SECRETS/database-server-password:/run/secrets/database-password:ro")
server dromex-server -d --network-alias server --ip 172.30.99.3 --env DROMEX_FRONT_DOOR="$FRONT_DOOR" "${AS_SERVER[@]}" "$IMAGE" > /dev/null
for _ in $(seq 1 60); do
  health="$(docker inspect --format '{{.State.Status}} {{.State.Health.Status}}' dromex-server)"
  [ "$health" = "running healthy" ] && break
  sleep 1
done
[ "$health" = "running healthy" ] || fail "the server is not healthy: $health"

begin "The server refuses to start with a wrong setting"
refuses() {
  local expected="$1"; shift
  if server dromex-wrong --rm "$@" "$IMAGE" > "$OUT/refused.log" 2>&1; then fail "it started: $expected"; fi
  grep -q "$expected" "$OUT/refused.log" || fail "it did not say: $expected"
  cat "$OUT/refused.log" >> "$OUT/refusals.log"
}
refuses DROMEX_FRONT_DOOR "${AS_SERVER[@]}"
refuses DROMEX_AUTH_SECRETS_FILE --env DROMEX_FRONT_DOOR="$FRONT_DOOR" --env DROMEX_AUTH_SECRETS=1:made-up-and-never-shown-0123456789 "${AS_SERVER[@]}"
refuses 'can change tables' --user 0:0 --env DROMEX_FRONT_DOOR="$FRONT_DOOR" --env DATABASE_URL=postgresql://dromex_master@database:5432/dromex \
  --volume "$SECRETS/database-master-password:/run/secrets/database-password:ro"
if grep -q made-up-and-never-shown "$OUT/refusals.log"; then fail "it showed a refused secret"; fi

begin "A stranger who guesses passwords is stopped, and nobody else"
cat > "$OUT/visitors.mjs" <<'JS'
// Plays the front door, or somebody inside who pretends to speak for others.
const [role] = process.argv.slice(2);
const site = 'https://owner.example.test';
const guess = async (visitor, name) => {
  const answer = await fetch('http://server:3000/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: site, 'x-forwarded-for': visitor },
    body: JSON.stringify({ email: `${name}@synthetic.invalid`, password: 'a synthetic wrong passphrase' }),
  });
  return answer.status;
};
const expect = (what, got, wanted) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(wanted)}`);
};
const answers = [];
if (role === 'front-door') {
  expect('the database answers', (await fetch('http://server:3000/ready')).status, 200);
  for (let i = 0; i < 6; i += 1) answers.push(await guess('203.0.113.66', `stranger-${i}`));
  expect('the stranger', answers, [401, 401, 401, 401, 401, 429]);
  expect('the stranger with a made-up address', await guess('198.51.100.8, 203.0.113.66', 'stranger-7'), 429);
  expect('somebody else', await guess('198.51.100.7', 'somebody-else'), 401);
} else {
  for (let i = 0; i < 6; i += 1) answers.push(await guess(`198.51.100.${20 + i}`, `pretender-${i}`));
  expect('somebody who is not the front door', answers, [401, 401, 401, 401, 401, 429]);
}
console.log(`${role}: as expected`);
JS
visit() {
  docker run --rm --network "$NET" --ip "$1" "${LOCKED[@]}" --volume "$OUT/visitors.mjs:/visitors.mjs:ro" "$IMAGE" node /visitors.mjs "$2" > "$OUT/visit.log" 2>&1 \
    || fail "$(grep -m1 Error: "$OUT/visit.log" | head -c 300)"
}
visit "$FRONT_DOOR" front-door
visit 172.30.99.9 pretender

begin "The other commands are in the package, and those for the Owner need a person at the screen"
docker run --rm --network none "${LOCKED[@]}" "$IMAGE" node apps/api/src/central/records-command.ts --help | grep -q take-out || fail "the records command does not run"
for action in create new-authenticator lost-everything finish stop skip-wait; do
  if docker run --rm --network none "${LOCKED[@]}" "$IMAGE" node apps/api/src/provisioning/owner-command.ts "$action" --secrets-folder /made/up \
    --database-url postgresql://dromex_master@database:5432/dromex --website https://owner.example.test > "$OUT/owner.log" 2>&1; then
    fail "the Owner command $action did something"
  fi
  grep -qx 'This works only at a screen, with a person in front of it. Nothing was changed.' "$OUT/owner.log" || fail "the Owner command $action does not ask for a person at the screen"
done

begin "No secret can be seen anywhere"
docker logs dromex-server > "$OUT/server.log" 2>&1
docker logs dromex-database > "$OUT/database.log" 2>&1
docker inspect dromex-server > "$OUT/server-settings.json"
docker inspect dromex-database > "$OUT/database-settings.json"
docker history --no-trunc "$IMAGE" > "$OUT/history.log"
docker exec --user 0:0 dromex-database psql -h 127.0.0.1 -U postgres -d dromex -Atc "SELECT rolname, rolpassword FROM pg_authid" > "$OUT/users.log"
grep -q 'dromex_server|SCRAM-SHA-256' "$OUT/users.log" || fail "the database users could not be read"
for file in "$OUT"/*.log "$OUT"/*.json; do
  if holds_a_secret "$file"; then fail "a secret can be read in $(basename "$file")"; fi
done

begin "The server stops when it is asked to"
docker stop --time 10 dromex-server > /dev/null
[ "$(docker inspect --format '{{.State.ExitCode}}' dromex-server)" = 0 ] || fail "it had to be killed"
docker rm -f dromex-server dromex-database > /dev/null
docker network rm "$NET" > /dev/null
rm -f "$OUT/look-for.txt"
echo "::notice title=Server package::All steps of the rehearsal worked."
