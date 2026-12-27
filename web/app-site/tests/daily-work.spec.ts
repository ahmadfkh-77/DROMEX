import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { expect, test, type Page } from '@playwright/test';

import { answersOnce, button, choose, goHome, nextCode, openFrom, printed, quiet, REAL, sameSignIn, signedOutElsewhere, typeCode, typePassword, watchFaults } from './support.ts';

/**
 * A day of work on the website, in the words of the person who does it. Every
 * name is made up. What one test saves, the next one finds.
 */
test.describe.configure({ mode: 'serial' });

let page: Page;
let faults: string[];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  faults = watchFaults(page);
});
// Where it stood, in words, when a test fails.
test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) console.log((await page.locator('body').innerText()).slice(0, 1500));
  expect(faults.splice(0)).toEqual([]);
});
test.afterAll(() => page.close());

test('only the right password and the right code open it', async () => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in to DROMEX' })).toBeVisible();
  await typePassword(page, 'wrong');
  await expect(page.getByRole('alert')).toContainText('The email address or password is not correct.');
  await expect(page.getByLabel('Password')).toHaveValue('');
  await typePassword(page);
  await typeCode(page, '12 34');
  await expect(page.getByRole('alert')).toBeVisible();
  await typeCode(page, await nextCode());
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByText('No loads recorded yet.')).toBeVisible();
  // Nothing of the sign-in can be read by a program in the page.
  expect(await page.evaluate(() => [document.cookie, localStorage.length, sessionStorage.length])).toEqual(['', 0, 0]);
});

test('a customer, a project and a material can be added', async () => {
  await openFrom(page, 'Records', 'Business Directory', /^02 Customers/);
  await button(page, 'Create Customer').click();
  await page.getByRole('radio', { name: 'Company' }).click();
  await page.getByLabel('Company name *').fill('Made-up Roads مشروع');
  await button(page, 'Save customer').click();
  await expect(button(page, 'Deactivate Made-up Roads مشروع')).toBeVisible();

  await button(page, 'Projects').click();
  await button(page, 'Create Project').click();
  await choose(page, /^Select/, 'Made-up Roads مشروع');
  await page.getByLabel('Project name *').fill('Coast Road');
  await page.getByLabel('Location / destination *').fill('Jounieh');
  await button(page, 'Save Project').click();
  await expect(button(page, 'Open Coast Road')).toBeVisible();

  await openFrom(page, 'Records', 'Business Directory', /^04 Item Catalog/);
  await page.getByLabel('New category name').fill('Quarry materials');
  await button(page, 'Create category').click();
  await expect(button(page, /^Quarry materials ⌄/)).toBeVisible();
  await page.getByLabel('Item name').fill('Gravel 20');
  await choose(page, /^No default unit/, 'Metric ton (t)');
  await page.getByRole('checkbox', { name: 'Supplier', exact: true }).click();
  await button(page, 'Create item').click();
  await expect(button(page, 'Quarry materials, 1 item')).toBeVisible();
});

test('a load of a supplier gets the number SUP-00001', async () => {
  await goHome(page);
  await button(page, /^Add Supplier Load/).click();
  await button(page, '+ New supplier').click();
  await page.getByRole('dialog').getByRole('textbox').first().fill('Made-up Quarry');
  await button(page, 'Save supplier').click();
  await expect(button(page, /^Made-up Quarry/)).toBeVisible();
  await page.getByRole('radio', { name: 'Project', exact: true }).click();
  await choose(page, /^Select project/, 'Coast Road');
  await button(page, 'Next').click();
  await button(page, /^Choose category/).click();
  await page.getByRole('dialog').getByText('Quarry materials').click();
  await page.getByRole('dialog').getByText('Gravel 20').click();
  await page.getByRole('radio', { name: 'Supplier Delivering' }).click();
  await page.getByRole('textbox').first().fill('24.5');
  await button(page, 'Next').click();
  await page.getByRole('textbox').first().fill('10');
  await button(page, 'Next').click();
  await expect(button(page, 'Total: $245.00. Change')).toBeVisible();
  // Photos stay on the phone, and the page says so.
  await button(page, 'Choose photo').click();
  await expect(page.getByText('Photos stay on the phone or the laptop.')).toBeVisible();
  await button(page, 'Save load').click();
  await expect(page.getByText(REAL ? 'Supplier load SUP-00001 confirmed.' : /Supplier load SUP-\S+ confirmed\./)).toBeVisible();
});

test('one tap is one load, also when the answer gets lost on the way', async () => {
  const lost = await answersOnce(page, 'incrementPurchase');
  await button(page, 'Add one trip for Supplier Delivering').click();
  await button(page, 'Confirm +1 Trip').click();
  await expect(page.getByText('2 trips · 49 t').first()).toBeVisible();
  expect(lost()).toEqual({ lost: 1, asked: 2 });
  await quiet(page);
  await expect(page.getByText('3 trips')).toHaveCount(0);
});

test('the company gets a name and a logo, and both are on every page', async () => {
  await openFrom(page, 'More', 'Setup', /^04 Company & VAT/);
  await button(page, /^PLANT COMPANY/).click();
  await page.getByRole('textbox').first().fill('Made-up Company');
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Choose Logo').click();
  await (await chooser).setFiles(fileURLToPath(new URL('../../../assets/dromex-icon.png', import.meta.url)));
  await expect(button(page, 'Remove Logo')).toBeVisible();
  await button(page, 'Save Company Settings').click();
  await expect(page.getByText(/Company profile saved/)).toBeVisible();
  await goHome(page);
  const logo = page.locator('img[src^="/api/app/logos/"]').first();
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(100);
});

test('an unfinished receipt is there again on another computer', async ({ browser }) => {
  await button(page, /^Make Receipt/).click();
  await choose(page, /select a project/, 'Coast Road');
  await button(page, 'Next').click();
  await button(page, /^Choose category/).click();
  await page.getByRole('dialog').getByText('Quarry materials').click();
  await page.getByRole('dialog').getByText('Gravel 20').click();
  await page.getByRole('radio', { name: 'Type a plate' }).click();
  await page.getByRole('radio', { name: 'Type a name' }).click();
  const fields = page.getByRole('textbox');
  for (const [i, typed] of [[0, '14000'], [1, '38500'], [3, 'B 12345'], [4, 'Made-up Driver']] as const) await fields.nth(i).fill(typed);
  await expect(button(page, 'Step 2 of 4. Draft saved')).toBeVisible();
  await quiet(page);

  const other = await browser.newContext();
  await sameSignIn(page.context(), other);
  const there = await other.newPage();
  await there.goto('/');
  await button(there, /^Make Receipt/).click();
  await expect(button(there, /^Coast Road/)).toBeVisible();
  await button(there, 'Next').click();
  await expect(there.getByText('Net weight')).toBeVisible();
  await expect(there.getByRole('textbox').nth(1)).toHaveValue('38500');
  await other.close();
});

test('somebody who was signed out goes on where they were', async () => {
  await button(page, 'Next').click();
  await button(page, /^Select/).click();
  await page.getByRole('dialog').getByText('Kilograms to metric tons').click();
  await quiet(page);
  await signedOutElsewhere(page);
  await page.getByRole('textbox').first().fill('12.5');
  const again = page.getByRole('dialog').filter({ hasText: 'You were signed out.' });
  await expect(again).toBeVisible();
  await typePassword(page);
  await typeCode(page, await nextCode());
  await expect(again).toHaveCount(0);
  await expect(page.getByRole('textbox').first()).toHaveValue('12.5');
  await button(page, 'Next').click();
  await expect(button(page, 'Total: $306.25. Change')).toBeVisible();
});

test('a load is confirmed with a signature, and its papers can be printed', async () => {
  const pad = page.getByText('Driver signs here');
  await pad.scrollIntoViewIfNeeded();
  const { x, y } = (await pad.boundingBox())!;
  await page.mouse.move(x, y - 60);
  await page.mouse.down();
  for (let i = 0; i < 10; i += 1) await page.mouse.move(x + i * 14, y - 60 - (i % 2) * 40);
  await page.mouse.up();
  await expect(page.locator('svg path[d*="L"]').last()).toBeVisible();
  await button(page, 'Confirm load').click();
  const question = page.getByRole('alertdialog', { name: 'Confirm this load?' });
  await question.getByRole('button', { name: 'Review again' }).click();
  await expect(question).toHaveCount(0);
  await button(page, 'Confirm load').click();
  await question.getByRole('button', { name: 'Confirm load' }).click();
  await expect(page.getByText('LOAD-00001').first()).toBeVisible();

  await button(page, 'Print Receipt').click();
  await expect.poll(async () => (await printed(page)).length).toBe(1);
  await button(page, /^Delivery Authorization/).click();
  await button(page, /^Share .*PDF/).click();
  await expect.poll(async () => (await printed(page)).length).toBe(2);
  const [receipt, authorization] = await printed(page);
  for (const paper of [receipt, authorization]) for (const word of ['Made-up Company', 'LOAD-00001', 'Made-up Roads مشروع', '24.500 t']) expect(paper).toContain(word);
  expect(receipt).toContain('$306.25');
  expect(authorization).not.toContain('$');
  expect(authorization).toContain('Driver signature: Made-up Driver');
  // The logo is inside the page itself, and the paper is as wide as the receipt.
  const frame = page.locator('iframe[title=Print]').first();
  expect(await frame.getAttribute('srcdoc')).toMatch(/<img[^>]+src="data:image\/png;base64,/);
  expect(await frame.getAttribute('srcdoc')).toContain('@page{size:58mm');
});

test('the list of loads is saved as an Excel file', async () => {
  await openFrom(page, 'More', 'Reports and Exports', /Reports Center/);
  await button(page, /^Report Generation/).click();
  const download = page.waitForEvent('download');
  await page.getByText('Loads and Sales', { exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^DROMEX-loads-.+\.xlsx$/);
  const bytes = await readFile(await file.path());
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  expect(bytes.length).toBeGreaterThan(3000);
});

test('the Back button of the browser goes back inside the app', async () => {
  await button(page, 'Projects').click();
  await button(page, 'Open Coast Road').click();
  await expect(page.getByText('PROJECT COMMAND CENTER')).toBeVisible();
  await expect(page.getByText('Supplier Loads').first()).toBeVisible();
  await page.goBack();
  await expect(button(page, 'Manage Coast Road')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
});

test('a narrow window shows the app as on the phone', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: '⌂ Home' }).or(page.getByRole('button', { name: /Home$/ })).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('what one person sees is gone for the next one after signing out', async () => {
  await openFrom(page, 'More', 'Setup', /Account Signed in as/);
  await button(page, 'Sign out').click();
  await expect(page.getByRole('heading', { name: 'Sign in to DROMEX' })).toBeVisible();
  await page.goBack().catch(() => undefined);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in to DROMEX' })).toBeVisible();
  expect(await page.evaluate(async () => (await fetch('/api/app/settings')).status)).toBe(401);
});
