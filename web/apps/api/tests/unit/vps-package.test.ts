import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { SECRET_FILES, SERVER_GROUP } from '../../src/setup/secrets.ts';

/**
 * The files of the server name the same users, addresses and secrets in several
 * places, and nothing but these tests would notice before the real server does.
 * Whether it all works is shown by the rehearsal (vps/rehearse.sh).
 */

const web = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
const read = (path: string) => readFileSync(web(path), 'utf8').replace(/\r\n/g, '\n');
const command = read('vps/dromex');
const compose = read('vps/compose.yaml');
const caddy = read('vps/Caddyfile');
const serverImage = read('apps/api/Dockerfile');
const websiteImage = read('apps/web/Dockerfile');

/** One part of the compose file, without its comments. */
function part(name: string): string {
  const services = compose.slice(compose.indexOf('\nservices:\n'), compose.indexOf('\nnetworks:\n'));
  const found = new RegExp(`\\n  ${name}:\\n((?:    .*\\n|\\n)+)`).exec(services)?.[1];
  if (found === undefined) throw new Error(`no part ${name}`);
  return found.replace(/^ *#.*\n/gm, '');
}
const constant = (name: string): string | undefined => new RegExp(`^${name}="?([^"\\n]+)"?$`, 'm').exec(command)?.[1]?.replace(/\$([A-Z_]+)/g, (_, other: string) => constant(other)!);

describe('the package for the server', () => {
  it('holds exactly the files that the command accepts', () => {
    const expected = constant('RELEASE_FILES')!.split(' ');
    const packed = /^install -m 0644 (.+) "\$folder\/"$/m.exec(read('vps/make-release.sh'))![1]!.split(' ');
    for (const file of packed) expect(existsSync(web(`vps/${file}`)), file).toBe(true);
    expect(['dromex', 'release.env', ...packed.map((file) => file.split('/').pop()!)].sort()).toEqual([...expected].sort());
  });

  it('opens only the front door, and shows the server its real address', () => {
    expect(compose.match(/^ +ports:/gm)).toHaveLength(1);
    expect(part('front-door')).toContain('- "0.0.0.0:80:80"\n      - "0.0.0.0:443:443"\n    environment:');
    const addressOf = (name: string) => /\n {6}door:\n {8}ipv4_address: (172\.30\.97\.\d+)\n/.exec(part(name))?.[1];
    const door = addressOf('front-door');
    expect(door).toBeDefined();
    // Without one of its own the server is given the first free one, which is that of the door.
    expect(addressOf('server')).toBeDefined();
    expect(addressOf('server')).not.toBe(door);
    expect(part('server')).toContain(`DROMEX_FRONT_DOOR: ${door}\n`);
    expect(part('front-door')).toMatch(/\n {4}networks:\n {6}outside:\n {6}door:\n {8}ipv4_address: \S+\n {4}\S/);
    expect(part('database')).toContain('networks: [data]');
    expect(compose).toContain('  door:\n    internal: true\n');
    expect(compose).toContain('  data:\n    internal: true\n');
  });

  it('gives every part the same limits, and its own user', () => {
    for (const name of ['front-door', 'server', 'database']) {
      expect(part(name)).toContain('<<: *every-part');
      expect(part(name)).toMatch(/mem_limit: \d/);
      expect(part(name)).toMatch(/pids_limit: \d/);
    }
    expect(part('server')).not.toMatch(/user:|cap_add/);
    expect(serverImage).toMatch(new RegExp(`^USER ${SERVER_GROUP}:${SERVER_GROUP}$`, 'm'));
    const doorUser = /user: "(\d+:\d+)"/.exec(part('front-door'))![1];
    expect(websiteImage).toContain(`chown ${doorUser} /data /config`);
    expect(websiteImage).toContain(`USER ${doorUser}`);
  });

  it('lets the server write only in the folder of the logos', () => {
    const folders = [...part('server').matchAll(/^ {6}- (\/\S+?):(\/\S+)$/gm)].map((found) => `${found[1]} ${found[2]}`);
    expect(folders.filter((folder) => !folder.endsWith(':ro'))).toEqual(['/var/lib/dromex/logos /logos']);
    expect(part('server')).toContain('DROMEX_LOGO_FOLDER: /logos\n');
    expect(part('server')).toContain('DROMEX_APP_ORIGIN: https://${DROMEX_APP_ADDRESS:?}\n');
    expect(command).toContain(`install -d -m 0755 -o ${SERVER_GROUP} -g ${SERVER_GROUP} "$LOGOS"`);
  });

  it('gives each part only its own secrets, and none as a setting', () => {
    const secretsOf = (name: string) => [...part(name).matchAll(/- \/etc\/dromex\/secrets\/([a-z-]+):\/run\/secrets\/\1:ro/g)].map((found) => found[1]).sort();
    expect(secretsOf('server')).toEqual([SECRET_FILES.auth, SECRET_FILES.server].sort());
    expect(secretsOf('database')).toEqual([SECRET_FILES.admin]);
    expect(secretsOf('front-door')).toEqual([]);
    expect(compose.match(/\/etc\/dromex/g)).toHaveLength(4);
    expect(command).toContain(`"$SECRETS/${SECRET_FILES.backup}:/run/backup-password:ro"`);
  });

  it('never fetches a part by itself, and builds the front door from one exact program', () => {
    expect(compose).toContain('pull_policy: never');
    for (const name of ['FRONT_DOOR', 'SERVER', 'DATABASE']) expect(compose).toContain(`image: \${DROMEX_${name}_IMAGE:?}`);
    expect(websiteImage).toMatch(/^FROM caddy:2\.11\.9-alpine@sha256:[0-9a-f]{64} AS front-door$/m);
  });

  it('lets the laptop into the folder of the backups, with its own key, only to read', () => {
    const rules = read('vps/dromex-copies.conf');
    expect(rules).toContain(`AuthorizedKeysFile ${constant('LAPTOP_KEY')}\n`);
    expect(rules).toContain(`ChrootDirectory ${constant('COPIES')}\n`);
    expect(`${constant('COPIES')}/backups`).toBe(constant('BACKUPS'));
    expect(rules).toContain('ForceCommand internal-sftp -R -d /backups\n');
    expect(rules).toContain('DisableForwarding yes\n');
  });

  it('keeps the two addresses apart, and lets no page use anything foreign', () => {
    const [owner, app] = [caddy.slice(caddy.indexOf('{$DROMEX_OWNER_ADDRESS} {'), caddy.indexOf('{$DROMEX_APP_ADDRESS} {')), caddy.slice(caddy.indexOf('{$DROMEX_APP_ADDRESS} {'))];
    expect(owner).toContain('@apps path /api/device /api/device/* /api/app /api/app/*\n');
    expect(owner.indexOf('handle @apps')).toBeLessThan(owner.indexOf('handle /api/*'));
    // Nothing of the dashboard, no recovery, and no page of the Owner can be reached at the address of the daily work.
    expect(app.match(/handle [^{]*\{/g)).toEqual(['handle @needed {', 'handle /api/* {', 'handle {']);
    expect(app).toContain('@needed path /api/device/* /api/app/* /api/session /api/auth/sign-in/email /api/auth/two-factor/verify-totp /api/auth/sign-out\n');
    expect(app.match(/import server/g)).toHaveLength(1);
    // What a person or a device saves may be large. Nothing else may, at both addresses.
    const large = '/api/app/* /api/device/sharing/*';
    expect(app).toContain(`@work path ${large}\n\t@other not path ${large}\n\trequest_body @work {\n\t\tmax_size 4MB\n\t}\n\trequest_body @other {\n\t\tmax_size 1MB\n\t}\n`);
    expect(owner).toContain('request_body {\n\t\tmax_size 1MB\n\t}\n');
    expect(app.slice(app.indexOf('handle /api/* {'), app.indexOf('handle {'))).toContain('respond 404');
    expect([owner, app].map((site) => /root \* (\S+)/.exec(site)?.[1])).toEqual(['/srv', '/srv-app']);
    expect(websiteImage).toMatch(/dist \/srv\nCOPY app-site\/built \/srv-app\n/);
    for (const site of [owner, app]) {
      expect(site).toContain('import protection');
      expect(site).toContain("default-src 'none'");
      expect(site).not.toMatch(/script-src[^;]*unsafe|https?:\/\/(?!server)/);
    }
  });

  it('takes a new version only with the fingerprint that the Owner types, and looks before it opens the file', () => {
    // Whoever gets into our place at GitHub could change the file and its fingerprint there, but not what the Owner was told.
    const update = command.slice(command.indexOf('\nupdate() {'), command.indexOf('\ngo_back() {'));
    expect(update).toContain('[[ "$fingerprint" =~ ^[0-9a-f]{64}$ ]] || stop');
    expect(update.indexOf('=~ ^[0-9a-f]{64}$')).toBeLessThan(update.indexOf('fetch_release "$version" "$fingerprint"'));
    const fetch = command.slice(command.indexOf('\nfetch_release() {'), command.indexOf('\nfetch_images() {'));
    const [compared, opened] = [fetch.indexOf('"$2  $WORK/$file" | sha256sum --check --status'), fetch.indexOf('tar ')];
    expect(compared).toBeGreaterThan(0);
    expect(compared).toBeLessThan(opened);
    // The one that lies next to the file proves nothing against such a person.
    expect(fetch).not.toContain('.sha256');
    expect(command).toContain('  update <version> <fingerprint>\n');
  });

  it('says after a restore which device sends first, because the others may have entered something with the same numbers (OQ-216)', () => {
    const restore = /^restore\(\) \{\n([\s\S]*?)\n\}/m.exec(command)![1]!;
    const words = ['DROMEX is again as it was on', 'tell_signed_out', 'Before anybody enters something new:', 'press "Compare"', 'Begin with the one where nothing waits to be sent.', 'all of them say "All sent"'];
    const places = words.map((text) => restore.replaceAll('\\"', '"').indexOf(text));
    expect(places.every((at) => at > 0), String(places)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('says in its status that something is wrong, without a second message about itself', () => {
    const status = command.slice(command.indexOf('\nstatus() {'), command.indexOf('\nCOMMAND='));
    // "return 1" would wake the alarm for surprises of the command (seen by the Owner on the first day).
    expect(status).toContain('say "Something needs attention."; exit 1;');
    expect(status).not.toMatch(/\breturn\b/);
    // Both addresses, because the daily work has one of its own.
    expect(status).toContain('answers "$(app_address)" /');
  });

  it('is plain text that Windows and Linux read in the same way', () => {
    for (const file of ['DROMEX-Backups.ps1', 'test-laptop.ps1']) expect(read(`vps/laptop/${file}`), file).toMatch(/^[\n\x20-\x7e]*$/);
    for (const file of ['dromex', 'make-release.sh', 'rehearse.sh', 'try-release.sh']) expect(readFileSync(web(`vps/${file}`), 'utf8'), file).not.toContain('\r');
  });
});
