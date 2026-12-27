import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import type { BrowserContext, Locator, Page } from '@playwright/test';

/** The made-up Owner: of the practice server, or of the rehearsal. Never printed. */
export const REAL = process.env['DROMEX_SITE_ADDRESS'] !== undefined;
const email = process.env['DROMEX_SITE_OWNER'] ?? 'owner@example.com';
const password = process.env['DROMEX_SITE_PASSWORD'] ?? 'made-up';
/** The code that the authenticator app shows now. The one of the rehearsal never says the same twice. */
export const nextCode = () =>
  REAL ? execFileSync(process.execPath, [fileURLToPath(new URL('../../apps/api/tests/e2e-support/code-now.ts', import.meta.url)), process.env['DROMEX_SITE_AUTHENTICATOR']!], { encoding: 'utf8' }).trim() : '123456';

/** A console message, an error in the page, or a word to another website is a fault. */
export function watchFaults(page: Page): string[] {
  const faults: string[] = [];
  const own = () => new URL(page.url() === 'about:blank' ? 'http://none' : page.url()).host;
  page.on('pageerror', (error) => faults.push(`page: ${error.message}`));
  page.on('console', (message) => {
    // A refused sign-in, or one that ended, is a line in the console of every browser.
    if (message.type() === 'error' && !/status of (401|422)|net::ERR_FAILED/.test(message.text())) faults.push(`console: ${message.text().slice(0, 300)}`);
  });
  page.on('request', (request) => {
    const { protocol, host } = new URL(request.url());
    if (!['data:', 'blob:', 'about:'].includes(protocol) && page.url() !== 'about:blank' && host !== own()) faults.push(`another website: ${protocol}//${host}`);
  });
  return faults;
}

export async function typePassword(page: Page, typed = password): Promise<void> {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(typed);
  await page.getByRole('button', { name: 'Continue' }).click();
}
export async function typeCode(page: Page, code: string): Promise<void> {
  await page.getByLabel('Authenticator code').fill(code);
  await page.getByRole('button', { name: 'Verify' }).click();
}

/** The same sign-in in another window, as on another computer. */
export async function sameSignIn(from: BrowserContext, to: BrowserContext): Promise<void> {
  await to.addCookies(await from.cookies());
}

export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
export const goHome = (page: Page) => button(page, 'Home').click();

/** Opens a page from one of the groups in Records or More. */
export async function openFrom(page: Page, menu: 'Records' | 'More', group: string, entry: RegExp): Promise<void> {
  await button(page, menu).click();
  await page.getByRole('button', { name: group }).first().click();
  await page.getByRole('button', { name: entry }).first().click();
}

/** The list that opens for "Select": looks for a name and takes it. */
export async function choose(page: Page, opener: string | RegExp, name: string): Promise<void> {
  await button(page, opener).click();
  await page.getByText(name, { exact: true }).last().click();
}

/** As a person does it: click on the field, then type. The click waits until the page is ready. */
export async function write(field: Locator, text: string): Promise<void> {
  await field.click();
  await field.fill(text);
}

/** Waits until nothing is on its way to the server. */
export const quiet = (page: Page) => page.waitForLoadState('networkidle');

/** The next answer to this call gets lost: the server did it, and the browser never hears. */
export async function answersOnce(page: Page, method: string): Promise<() => { lost: number; asked: number }> {
  const seen = { lost: 0, asked: 0 };
  await page.route('**/api/app/call', async (route) => {
    if (route.request().postDataJSON().method !== method) return route.fallback();
    seen.asked += 1;
    if (seen.lost > 0) return route.fallback();
    await route.fetch();
    seen.lost += 1;
    return route.abort();
  });
  return () => ({ ...seen });
}

/** As when the time of a sign-in is over: this browser's one is not worth anything any more. */
export const signedOutElsewhere = (page: Page) => page.context().clearCookies();

/** What stands on the pages that went to the print window, the newest last. */
export async function printed(page: Page): Promise<string[]> {
  // One that is still being opened has no words yet.
  return page.locator('iframe[title=Print]').evaluateAll((frames) => (frames as HTMLIFrameElement[]).map((frame) => frame.contentDocument?.body?.innerText.trim() ?? '').filter((words) => words !== ''));
}
