/**
 * The address of the database without its password: which computer, which user,
 * which database. The password lies in a file of its own.
 */

/** Null when the text is no such address. */
function parse(address: string): URL | null {
  if (!/^postgres(ql)?:\/\//.test(address) || !URL.canParse(address)) return null;
  const url = new URL(address);
  // Without these two there is no place for a password, and it would be left out silently.
  return url.hostname === '' || url.username === '' ? null : url;
}

/** Also as `?password=`, which the database driver would use as well. */
export function holdsPassword(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const url = new URL(address);
  return url.password !== '' || url.searchParams.has('password');
}

/** Null when the text is not the address of a PostgreSQL database with a user name. */
export function withUserAndPassword(address: string, password: string, user?: string): string | null {
  const url = parse(address);
  if (url === null) return null;
  if (user !== undefined) url.username = encodeURIComponent(user);
  url.password = encodeURIComponent(password);
  return url.toString();
}
