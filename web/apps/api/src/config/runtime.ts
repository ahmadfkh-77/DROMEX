import { isIP } from 'node:net';

import type { AuthEnvironment, AuthSecret, AuthSettings } from '../auth/config.ts';
import { holdsPassword, withUserAndPassword } from './database-address.ts';
import { readSecretFile } from './secret-file.ts';

/**
 * Validated process configuration, read once at process start.
 *
 * The environment arrives as a parameter rather than being read from
 * `process.env` here, so only the entry point touches the real environment
 * and tests pass plain objects. This module never loads a `.env` file.
 *
 * Error messages name the offending variable and never include a value,
 * because a misconfigured value may itself be a secret.
 *
 * Only presence and simple shape are checked here. Secret shape, version
 * uniqueness, origin normalisation, and the insecure-cookie rule are enforced
 * by `createAuthOptions`, which is the single place those rules live.
 *
 * The real server takes its two secrets from files (`DROMEX_AUTH_SECRETS_FILE`,
 * `DATABASE_PASSWORD_FILE`) and refuses them in the environment, where any
 * tool that lists the settings of a container would show them.
 */

/** The website for the daily work (DEC-730). */
export interface AppSiteSettings {
  /** Its address, for example https://app.example.com. Never the one of the Owner's pages. */
  origin: string;
  /** Where the server keeps the company logos. */
  logoFolder: string;
}

export interface RuntimeConfig {
  databaseUrl: string;
  host: string;
  port: number;
  auth: AuthSettings;
  /**
   * The staff switch (DEC-717): whether anyone but the Owner may sign in on the
   * phone and Windows apps. Off unless turned on by name.
   */
  staffDeviceSignIn: boolean;
  /** The one address that may say which visitor it speaks for. Required on the real server. */
  frontDoor?: string;
  /** Required on the real server. Elsewhere the website is only there when both settings are. */
  appSite?: AppSiteSettings;
}

type Environment = Readonly<Record<string, string | undefined>>;

const ENVIRONMENTS: readonly AuthEnvironment[] = ['development', 'test', 'production'];

/**
 * Variables Better Auth reads from the process environment by itself when
 * `secrets` is not configured explicitly. DROMEX always configures it, but a
 * leftover value is still refused: two sources for one secret is exactly the
 * ambiguity that ends with data encrypted under a key nobody has recorded.
 */
const AMBIENT_BETTER_AUTH_SECRETS = ['BETTER_AUTH_SECRETS', 'BETTER_AUTH_SECRET', 'AUTH_SECRET'] as const;

/** `<version>:<value>`: a positive version with no leading zero, and no whitespace or comma in the value. */
const SECRET_ENTRY = /^([1-9][0-9]{0,8}):([^\s,]+)$/;

function required(env: Environment, name: string): string {
  const value = env[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`${name} is required and has no default.`);
  }
  return value;
}

/** Reads the secret a `..._FILE` setting points at. The name is for the message. */
export type SecretReader = (name: string, path: string) => string;

const given = (value: string | undefined): value is string => value !== undefined && value !== '';

function onlyOneSource(name: string, fileName: string): Error {
  return new Error(`${name} and ${fileName} both hold a secret. Keep it in the file only. The values are not shown.`);
}

function refuseAmbiguousSecrets(env: Environment): void {
  const legacy = env['DROMEX_AUTH_SECRET'];
  if (legacy !== undefined && legacy !== '') {
    throw new Error(
      'DROMEX_AUTH_SECRET is no longer supported: supply versioned secrets through DROMEX_AUTH_SECRETS. The value itself is not shown.',
    );
  }

  for (const name of AMBIENT_BETTER_AUTH_SECRETS) {
    const value = env[name];
    if (value !== undefined && value !== '') {
      throw new Error(
        `${name} is set in the environment. Better Auth can read it on its own, so DROMEX refuses to start rather than risk an ambiguous secret. Remove it and use DROMEX_AUTH_SECRETS. The value itself is not shown.`,
      );
    }
  }
}

/**
 * Parses `DROMEX_AUTH_SECRETS`, a comma-separated list of `<version>:<value>`
 * entries, for example `2:<current>,1:<previous>`.
 */
function parseSecrets(env: Environment, real: boolean, readSecret: SecretReader): AuthSecret[] {
  const file = env['DROMEX_AUTH_SECRETS_FILE'];
  if (given(file) && given(env['DROMEX_AUTH_SECRETS'])) throw onlyOneSource('DROMEX_AUTH_SECRETS', 'DROMEX_AUTH_SECRETS_FILE');
  const raw = given(file) || real ? readSecret('DROMEX_AUTH_SECRETS_FILE', required(env, 'DROMEX_AUTH_SECRETS_FILE')) : required(env, 'DROMEX_AUTH_SECRETS');

  return raw.split(',').map((entry, index) => {
    const match = SECRET_ENTRY.exec(entry);
    if (!match) {
      throw new Error(
        `DROMEX_AUTH_SECRETS entry ${index + 1} is malformed: each entry must be <version>:<secret>, with a positive whole-number version and no whitespace. Values are not shown.`,
      );
    }
    return { version: Number(match[1]), value: match[2]! };
  });
}

function parseDatabaseUrl(env: Environment, real: boolean, readSecret: SecretReader): string {
  const address = required(env, 'DATABASE_URL');
  const file = env['DATABASE_PASSWORD_FILE'];
  if (!given(file) && !real) return address;

  const passwordFile = required(env, 'DATABASE_PASSWORD_FILE');
  if (holdsPassword(address)) throw onlyOneSource('DATABASE_URL', 'DATABASE_PASSWORD_FILE');
  const complete = withUserAndPassword(address, readSecret('DATABASE_PASSWORD_FILE', passwordFile));
  if (complete === null) {
    throw new Error('DATABASE_URL must name the user, the computer and the database: postgresql://user@computer:5432/database. The value itself is not shown.');
  }
  return complete;
}

/** One exact address: a range or a name could let somebody else speak for a visitor. */
function parseFrontDoor(env: Environment, real: boolean): string | undefined {
  const value = env['DROMEX_FRONT_DOOR'];
  if (!given(value) && !real) return undefined;
  const address = required(env, 'DROMEX_FRONT_DOOR');
  if (isIP(address) === 0) throw new Error('DROMEX_FRONT_DOOR must be the one exact IP address of the front door.');
  return address;
}

function parseAppSite(env: Environment, real: boolean, dashboards: readonly string[]): AppSiteSettings | undefined {
  if (!real && !given(env['DROMEX_APP_ORIGIN']) && !given(env['DROMEX_LOGO_FOLDER'])) return undefined;
  const origin = required(env, 'DROMEX_APP_ORIGIN');
  const logoFolder = required(env, 'DROMEX_LOGO_FOLDER');
  // The same rule for a wrong address as for the others comes when sign-in is set up.
  if (dashboards.includes(origin)) throw new Error('DROMEX_APP_ORIGIN must not be one of DROMEX_AUTH_TRUSTED_ORIGINS: the website for the daily work has an address of its own.');
  return { origin, logoFolder };
}

function parseEnvironment(env: Environment): AuthEnvironment {
  const value = required(env, 'DROMEX_ENVIRONMENT');
  if (!ENVIRONMENTS.includes(value as AuthEnvironment)) {
    throw new Error(`DROMEX_ENVIRONMENT must be one of: ${ENVIRONMENTS.join(', ')}.`);
  }
  return value as AuthEnvironment;
}

function parseBoolean(env: Environment, name: string): boolean {
  const value = env[name];
  if (value === undefined || value === '') return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`${name} must be exactly "true" or "false".`);
}

function parsePort(env: Environment): number {
  const value = env['API_PORT'];
  if (value === undefined || value === '') return 3000;

  const port = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('API_PORT must be an integer between 1 and 65535.');
  }
  return port;
}

export function loadRuntimeConfig(env: Environment, readSecret: SecretReader = readSecretFile): RuntimeConfig {
  refuseAmbiguousSecrets(env);
  const host = env['API_HOST'];
  const environment = parseEnvironment(env);
  const real = environment === 'production';
  const auth: AuthSettings = {
    environment,
    secrets: parseSecrets(env, real, readSecret),
    baseURL: required(env, 'DROMEX_AUTH_BASE_URL'),
    trustedOrigins: required(env, 'DROMEX_AUTH_TRUSTED_ORIGINS')
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ''),
    allowInsecureCookies: parseBoolean(env, 'DROMEX_AUTH_ALLOW_INSECURE_COOKIES'),
  };

  return {
    databaseUrl: parseDatabaseUrl(env, real, readSecret),
    host: host !== undefined && host.trim() !== '' ? host : '0.0.0.0',
    port: parsePort(env),
    auth,
    staffDeviceSignIn: parseBoolean(env, 'DROMEX_STAFF_DEVICE_SIGN_IN'),
    frontDoor: parseFrontDoor(env, real),
    appSite: parseAppSite(env, real, auth.trustedOrigins),
  };
}
