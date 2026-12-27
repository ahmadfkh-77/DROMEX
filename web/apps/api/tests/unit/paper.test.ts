import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fromPaper, toPaper } from '../../src/setup/paper.ts';
import { SECRET_FILES } from '../../src/setup/secrets.ts';
import { runSetupCommand, type SetupMachine } from '../../src/setup/setup-command.ts';

/**
 * Two secrets are also kept on paper, away from the server: without the first
 * no backup can be opened, without the second nobody's authenticator works
 * after a disaster.
 */

let folder: string;
const secrets = () => join(folder, 'secrets');
const inFile = (name: string) => readFileSync(join(secrets(), name), 'utf8');

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'dromex-paper-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** A person at the screen. What they are asked for is written down, and what they type is given back. */
function person(answers: string[], asked: string[] = []): SetupMachine {
  return {
    isAdministrator: () => true,
    giveToGroup: async () => undefined,
    readSecret: (_name, path) => readFileSync(path, 'utf8'),
    ask: async (label) => {
      asked.push(label);
      const answer = answers.shift();
      if (answer === undefined) throw new Error('nobody types this');
      return answer;
    },
  };
}

async function run(argv: string[], machine: SetupMachine) {
  const out = { stdout: '', stderr: '' };
  const code = await runSetupCommand([...argv, '--secrets-folder', secrets()], { stdout: { write: (chunk: string) => (out.stdout += chunk) }, stderr: { write: (chunk: string) => (out.stderr += chunk) } }, machine);
  return { code, ...out, all: `${out.stdout}${out.stderr}` };
}

/** The two lines of signs, as somebody copies them. */
async function copied(): Promise<[string, string]> {
  const asked: string[] = [];
  const shown = await run(['show-paper'], person([''], asked));
  expect(shown.code).toBe(0);
  const lines = asked[0]!.split('\n').map((line) => line.trim()).filter((line) => /^[0-9a-z]{4}( [0-9a-z]{4})+$/.test(line));
  expect(lines).toHaveLength(2);
  return lines as [string, string];
}

describe('a secret on paper', () => {
  const SECRET = '0123456789abcdefghjkmnpqrstv';

  it('is written in groups of four, with one group more that finds a mistake', () => {
    const paper = toPaper(SECRET);
    expect(paper).toMatch(/^0123 4567 89ab cdef ghjk mnpq rstv [0-9a-z]{4}$/);
    expect(fromPaper(paper, SECRET.length)).toBe(SECRET);
  });

  it('is read however it is typed: capitals, no spaces, dashes, and O, I and L for the signs they look like', () => {
    const paper = toPaper(SECRET);
    for (const typed of [paper.toUpperCase(), paper.replaceAll(' ', ''), `  ${paper.replaceAll(' ', '-')} `, paper.replaceAll('0', 'O').replaceAll('1', 'l'), paper.replaceAll('1', 'I')]) {
      expect(fromPaper(typed, SECRET.length), typed).toBe(SECRET);
    }
  });

  it('is refused with one sign wrong, two signs changed over, or one missing', () => {
    const paper = toPaper(SECRET).replaceAll(' ', '');
    let found = 0;
    for (let index = 0; index < paper.length; index += 1) {
      const other = paper[index] === '7' ? '8' : '7';
      if (fromPaper(paper.slice(0, index) + other + paper.slice(index + 1), SECRET.length) === null) found += 1;
    }
    expect(found).toBe(paper.length);
    expect(fromPaper(paper.slice(1), SECRET.length)).toBeNull();
    expect(fromPaper(`${paper[1]}${paper[0]}${paper.slice(2)}`, SECRET.length)).toBeNull();
    expect(fromPaper('', SECRET.length)).toBeNull();
    expect(fromPaper(`${paper}0`, SECRET.length)).toBeNull();
  });
});

describe('the paper of the server', () => {
  beforeEach(async () => {
    expect((await run(['make-secrets'], person([]))).code).toBe(0);
  });

  it('shows exactly the two secrets that are needed after a disaster, and nothing of them stays', async () => {
    const [password, secret] = await copied();
    expect(fromPaper(password, inFile(SECRET_FILES.backup).length)).toBe(inFile(SECRET_FILES.backup));
    expect(`1:${fromPaper(secret, 52)}`).toBe(inFile(SECRET_FILES.auth));

    // Shown with the question, which clears the screen once it is answered; never as ordinary output, which a file could catch.
    const asked: string[] = [];
    const { all } = await run(['show-paper'], person([''], asked));
    for (const file of Object.values(SECRET_FILES)) expect(all).not.toContain(inFile(file).replace('1:', '').slice(0, 4));
    for (const file of [SECRET_FILES.admin, SECRET_FILES.master, SECRET_FILES.server, SECRET_FILES.reader]) expect(asked.join()).not.toContain(inFile(file).slice(0, 4));
    expect(asked[0]).toMatch(/[Nn]ever.*(photo|chat)/s);
  });

  it('is checked by typing it in again', async () => {
    const [password, secret] = await copied();
    expect(await run(['check-paper'], person([password, secret]))).toMatchObject({ code: 0, stderr: '' });
    for (const wrong of [[password, password], [secret, secret], ['', secret], [password.replace(/^..../, '7777'), secret]]) {
      const result = await run(['check-paper'], person(wrong));
      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/not the same/);
    }
  });

  it('is needed on a new server, which then opens the old backups and codes', async () => {
    const [password, secret] = await copied();
    const old = Object.fromEntries(Object.values(SECRET_FILES).map((file) => [file, inFile(file)]));
    rmSync(secrets(), { recursive: true });

    const result = await run(['make-secrets', '--from-paper', 'yes'], person([password, secret]));
    expect(result.code).toBe(0);
    expect(inFile(SECRET_FILES.backup)).toBe(old[SECRET_FILES.backup]);
    expect(inFile(SECRET_FILES.auth)).toBe(old[SECRET_FILES.auth]);
    for (const file of [SECRET_FILES.admin, SECRET_FILES.master, SECRET_FILES.server, SECRET_FILES.reader]) expect(inFile(file)).not.toBe(old[file]);
  });

  it('lets a mistake be typed again, three times', async () => {
    const [password, secret] = await copied();
    rmSync(secrets(), { recursive: true });
    const asked: string[] = [];
    expect((await run(['make-secrets', '--from-paper', 'yes'], person(['wrong', password, 'wrong', 'wrong', secret], asked))).code).toBe(0);
    expect(asked).toHaveLength(5);

    rmSync(secrets(), { recursive: true });
    const refused = await run(['make-secrets', '--from-paper', 'yes'], person(['my own made-up words', 'wrong', 'wrong', password, secret]));
    expect(refused.code).toBe(1);
    expect(refused.all).not.toContain('made-up');
    expect(readdirSync(folder)).toEqual([]);
  });

  it('never replaces secrets, not even with those on paper, and does not ask for them first', async () => {
    const asked: string[] = [];
    const result = await run(['make-secrets', '--from-paper', 'yes'], person([], asked));
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/already/);
    expect(asked).toEqual([]);
  });

  it('says so when the server secret has another form, and shows nothing', async () => {
    rmSync(secrets(), { recursive: true });
    mkdirSync(secrets());
    writeFileSync(join(secrets(), SECRET_FILES.backup), '0123456789abcdefghjkmnpqrstv');
    writeFileSync(join(secrets(), SECRET_FILES.auth), '2:made-up-and-longer,1:made-up');
    const asked: string[] = [];
    const result = await run(['show-paper'], person([''], asked));
    expect(result.code).toBe(1);
    expect(result.all).not.toContain('made-up');
    expect(asked).toEqual([]);
  });

  it('needs a person at the screen', async () => {
    const { ask: _nobody, ...nobody } = person([]);
    const result = await run(['show-paper'], { ...nobody, ask: async () => Promise.reject(new (await import('../../src/provisioning/errors.ts')).OwnerProvisioningError('not_interactive')) });
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/terminal/);
  });
});
