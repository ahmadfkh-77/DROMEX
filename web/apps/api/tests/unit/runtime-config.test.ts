import { Client } from 'pg';
import { describe, expect, it } from 'vitest';

import { loadRuntimeConfig } from '../../src/config/runtime.ts';
import { syntheticSecret } from '../helpers/auth-settings.ts';

const REQUIRED = [
  'DATABASE_URL',
  'DROMEX_ENVIRONMENT',
  'DROMEX_AUTH_SECRETS',
  'DROMEX_AUTH_BASE_URL',
  'DROMEX_AUTH_TRUSTED_ORIGINS',
] as const;

function validEnvironment(overrides: Record<string, string | undefined> = {}) {
  return {
    DATABASE_URL: 'postgresql://127.0.0.1:1/unused',
    DROMEX_ENVIRONMENT: 'development',
    DROMEX_AUTH_SECRETS: `1:${syntheticSecret()}`,
    DROMEX_AUTH_BASE_URL: 'http://127.0.0.1:3000',
    DROMEX_AUTH_TRUSTED_ORIGINS: 'http://127.0.0.1:5173',
    ...overrides,
  };
}

function rejection(environment: Record<string, string | undefined>): string {
  try {
    loadRuntimeConfig(environment, readSecret);
  } catch (error) {
    return `${(error as Error).message}\n${(error as Error).stack ?? ''}`;
  }
  throw new Error('expected the environment to be rejected');
}

/** The real server: no secret in the environment, only where it lies. */
const FILES: Record<string, string> = {
  '/run/secrets/database-server-password': 'made-up-database-password-0123456789',
  '/run/secrets/auth-secrets': '1:made-up-server-secret-0123456789-0123456789',
};
const readSecret = (_name: string, path: string) => {
  const secret = FILES[path];
  if (secret === undefined) throw new Error('no such made-up file');
  return secret;
};

function productionEnvironment(overrides: Record<string, string | undefined> = {}) {
  return {
    DATABASE_URL: 'postgresql://dromex_server@database:5432/dromex',
    DATABASE_PASSWORD_FILE: '/run/secrets/database-server-password',
    DROMEX_ENVIRONMENT: 'production',
    DROMEX_AUTH_SECRETS_FILE: '/run/secrets/auth-secrets',
    DROMEX_AUTH_BASE_URL: 'https://owner.example.test',
    DROMEX_AUTH_TRUSTED_ORIGINS: 'https://owner.example.test',
    DROMEX_FRONT_DOOR: '172.30.0.2',
    DROMEX_APP_ORIGIN: 'https://app.example.test',
    DROMEX_LOGO_FOLDER: '/logos',
    ...overrides,
  };
}

describe('the website for the daily work (DEC-730)', () => {
  it('has its own address and the logo folder on the real server', () => {
    expect(loadRuntimeConfig(productionEnvironment(), readSecret).appSite).toEqual({ origin: 'https://app.example.test', logoFolder: '/logos' });
    for (const name of ['DROMEX_APP_ORIGIN', 'DROMEX_LOGO_FOLDER']) expect(rejection(productionEnvironment({ [name]: undefined })), name).toContain(name);
  });

  it('is not there without both settings elsewhere', () => {
    expect(loadRuntimeConfig(validEnvironment(), readSecret).appSite).toBeUndefined();
    expect(rejection(validEnvironment({ DROMEX_APP_ORIGIN: 'http://localhost:5175' }))).toContain('DROMEX_LOGO_FOLDER');
    expect(rejection(validEnvironment({ DROMEX_LOGO_FOLDER: '/logos' }))).toContain('DROMEX_APP_ORIGIN');
  });

  it('is never at the address of the Owner\'s pages', () => {
    expect(rejection(productionEnvironment({ DROMEX_APP_ORIGIN: 'https://owner.example.test' }))).toContain('an address of its own');
  });
});

describe('secrets from files', () => {
  it('reads both secrets of the real server from their files', () => {
    const config = loadRuntimeConfig(productionEnvironment(), readSecret);

    expect(config.databaseUrl).toBe('postgresql://dromex_server:made-up-database-password-0123456789@database:5432/dromex');
    expect(config.auth.secrets).toEqual([{ version: 1, value: 'made-up-server-secret-0123456789-0123456789' }]);
  });

  it.each([
    ['the server secret', { DROMEX_AUTH_SECRETS_FILE: undefined, DROMEX_AUTH_SECRETS: `1:${'z'.repeat(40)}` }, 'DROMEX_AUTH_SECRETS_FILE'],
    ['the database password', { DATABASE_PASSWORD_FILE: undefined, DATABASE_URL: `postgresql://dromex_server:${'z'.repeat(40)}@database:5432/dromex` }, 'DATABASE_PASSWORD_FILE'],
    ['the database password as a setting of the address', { DATABASE_PASSWORD_FILE: undefined, DATABASE_URL: `postgresql://dromex_server@database/dromex?password=${'z'.repeat(40)}` }, 'DATABASE_PASSWORD_FILE'],
  ])('refuses %s in the environment of the real server, and does not show it', (_what, overrides, named) => {
    const text = rejection(productionEnvironment(overrides));

    expect(text).toContain(named);
    expect(text).not.toContain('zzz');
  });

  it.each([
    ['the server secret', { DROMEX_AUTH_SECRETS: `1:${'z'.repeat(40)}` }, 'DROMEX_AUTH_SECRETS_FILE'],
    ['the database password', { DATABASE_URL: `postgresql://dromex_server:${'z'.repeat(40)}@database:5432/dromex` }, 'DATABASE_PASSWORD_FILE'],
    ['the database password as a setting of the address', { DATABASE_URL: `postgresql://dromex_server@database/dromex?password=${'z'.repeat(40)}` }, 'DATABASE_PASSWORD_FILE'],
  ])('refuses %s from two places at once, anywhere', (_what, overrides, named) => {
    for (const DROMEX_ENVIRONMENT of ['production', 'development', 'test']) {
      const text = rejection(productionEnvironment({ ...overrides, DROMEX_ENVIRONMENT }));

      expect(text).toContain(named);
      expect(text).toMatch(/both/);
      expect(text).not.toContain('zzz');
    }
  });

  it('refuses a database address it cannot put the password into, and does not show it', () => {
    for (const address of ['database zzz', 'postgresql:///zzz', 'postgresql://zzz:5432/dromex', 'mysql://zzz@database/dromex']) {
      const text = rejection(productionEnvironment({ DATABASE_URL: address }));

      expect(text.split('\n')[0], address).toContain('DATABASE_URL');
      expect(text, address).not.toContain('zzz');
    }
  });

  it('puts every password in unchanged, whatever signs it holds', () => {
    const awkward = 'a%41/b@c:d?e#f+g&h=i';
    const { databaseUrl } = loadRuntimeConfig(productionEnvironment(), (name, path) => (name === 'DATABASE_PASSWORD_FILE' ? awkward : readSecret(name, path)));

    expect(new Client({ connectionString: databaseUrl })).toMatchObject({ user: 'dromex_server', password: awkward, host: 'database', port: 5432, database: 'dromex' });
  });
});

describe('the front door', () => {
  it('is one exact address', () => {
    expect(loadRuntimeConfig(productionEnvironment(), readSecret).frontDoor).toBe('172.30.0.2');
    expect(loadRuntimeConfig(productionEnvironment({ DROMEX_FRONT_DOOR: 'fd00::2' }), readSecret).frontDoor).toBe('fd00::2');
  });

  it('is needed on the real server and nowhere else', () => {
    expect(rejection(productionEnvironment({ DROMEX_FRONT_DOOR: undefined }))).toContain('DROMEX_FRONT_DOOR');
    expect(rejection(productionEnvironment({ DROMEX_FRONT_DOOR: '' }))).toContain('DROMEX_FRONT_DOOR');
    expect(loadRuntimeConfig(validEnvironment()).frontDoor).toBeUndefined();
  });

  it.each(['true', '1', '*', 'loopback', 'uniquelocal', 'caddy', '172.30.0.0/16', '0.0.0.0/0', '172.30.0.2,172.30.0.3', ' 172.30.0.2', '172.30.0.2:80'])(
    'refuses "%s", which could mean more than one machine',
    (value) => {
      expect(rejection(productionEnvironment({ DROMEX_FRONT_DOOR: value }))).toContain('DROMEX_FRONT_DOOR');
      expect(rejection(validEnvironment({ DROMEX_FRONT_DOOR: value }))).toContain('DROMEX_FRONT_DOOR');
    },
  );
});

describe('runtime configuration', () => {
  it('parses a complete environment', () => {
    const [newer, older] = [syntheticSecret(), syntheticSecret()];
    const environment = validEnvironment({
      DROMEX_AUTH_SECRETS: `2:${newer},1:${older}`,
      DROMEX_AUTH_TRUSTED_ORIGINS: ' http://127.0.0.1:5173 , http://localhost:5173 ',
    });

    const config = loadRuntimeConfig(environment);

    expect(config.databaseUrl).toBe('postgresql://127.0.0.1:1/unused');
    expect(config.auth.environment).toBe('development');
    expect(config.auth.secrets).toEqual([
      { version: 2, value: newer },
      { version: 1, value: older },
    ]);
    expect(config.auth).not.toHaveProperty('secret');
    expect(config.auth.baseURL).toBe('http://127.0.0.1:3000');
    expect(config.auth.trustedOrigins).toEqual(['http://127.0.0.1:5173', 'http://localhost:5173']);
    expect(config.auth.allowInsecureCookies).toBe(false);
    expect(config.port).toBe(3000);
    expect(config.host).toBe('0.0.0.0');
  });

  it('refuses to start when any required variable is missing or empty, naming it without echoing values', () => {
    for (const name of REQUIRED) {
      const environment = validEnvironment();
      for (const absent of [undefined, '', '   ']) {
        const text = rejection({ ...environment, [name]: absent });
        expect(text).toContain(name);
        expect(text).not.toContain(environment.DROMEX_AUTH_SECRETS.slice(2));
        expect(text).not.toContain('127.0.0.1');
      }
    }
  });

  it.each([
    ['no version separator', 'abcdef'],
    ['an empty version', ':value-that-is-long-enough-to-pass-anything'],
    ['a non-numeric version', 'v1:value-that-is-long-enough-to-pass-anything'],
    ['version zero', '0:value-that-is-long-enough-to-pass-anything'],
    ['a leading-zero version', '01:value-that-is-long-enough-to-pass-anything'],
    ['whitespace around an entry', ' 1:value-that-is-long-enough-to-pass-anything'],
    ['whitespace inside a value', '1:value that is long enough to pass anything'],
    ['an empty value', '1:'],
    ['an empty entry', '1:value-that-is-long-enough-to-pass-anything,,2:another-value-long-enough-here'],
  ])('refuses DROMEX_AUTH_SECRETS with %s, without echoing it', (_label, value) => {
    const text = rejection(validEnvironment({ DROMEX_AUTH_SECRETS: value }));

    expect(text).toContain('DROMEX_AUTH_SECRETS');
    expect(text).not.toContain('value-that-is-long-enough');
    expect(text).not.toContain('value that is long');
  });

  it('refuses the retired single-secret variable rather than guessing which to use', () => {
    const legacy = syntheticSecret();
    const text = rejection(validEnvironment({ DROMEX_AUTH_SECRET: legacy }));

    expect(text).toContain('DROMEX_AUTH_SECRET');
    expect(text).not.toContain(legacy);
  });

  it.each(['BETTER_AUTH_SECRETS', 'BETTER_AUTH_SECRET', 'AUTH_SECRET'])(
    'refuses an ambient %s that Better Auth would otherwise read on its own',
    (name) => {
      const ambient = `9:${syntheticSecret()}`;
      const text = rejection(validEnvironment({ [name]: ambient }));

      expect(text).toContain(name);
      expect(text).not.toContain(ambient);
    },
  );

  it('ignores an empty ambient Better Auth variable, which Better Auth itself ignores', () => {
    expect(() => loadRuntimeConfig(validEnvironment({ BETTER_AUTH_SECRETS: '' }))).not.toThrow();
  });

  it('refuses an unrecognised environment name without echoing it', () => {
    const text = rejection(validEnvironment({ DROMEX_ENVIRONMENT: 'staging-bogus' }));

    expect(text).toMatch(/DROMEX_ENVIRONMENT/);
    expect(text.split('\n')[0]).not.toContain('staging-bogus');
  });

  it('accepts only an explicit true or false for the insecure-cookie flag', () => {
    expect(
      loadRuntimeConfig(validEnvironment({ DROMEX_AUTH_ALLOW_INSECURE_COOKIES: 'true' })).auth
        .allowInsecureCookies,
    ).toBe(true);
    expect(() =>
      loadRuntimeConfig(validEnvironment({ DROMEX_AUTH_ALLOW_INSECURE_COOKIES: 'yes' })),
    ).toThrow(/DROMEX_AUTH_ALLOW_INSECURE_COOKIES/);
  });

  it('keeps staff sign-in on devices off unless it is exactly "true" (DEC-717)', () => {
    expect(loadRuntimeConfig(validEnvironment()).staffDeviceSignIn).toBe(false);
    expect(loadRuntimeConfig(validEnvironment({ DROMEX_STAFF_DEVICE_SIGN_IN: 'false' })).staffDeviceSignIn).toBe(false);
    expect(loadRuntimeConfig(validEnvironment({ DROMEX_STAFF_DEVICE_SIGN_IN: 'true' })).staffDeviceSignIn).toBe(true);
    for (const value of ['yes', '1', 'TRUE', ' true']) {
      expect(() => loadRuntimeConfig(validEnvironment({ DROMEX_STAFF_DEVICE_SIGN_IN: value }))).toThrow(/DROMEX_STAFF_DEVICE_SIGN_IN/);
    }
  });

  it('refuses an invalid listening port', () => {
    for (const port of ['abc', '0', '70000', '3000.5']) {
      expect(() => loadRuntimeConfig(validEnvironment({ API_PORT: port }))).toThrow(/API_PORT/);
    }
  });
});
