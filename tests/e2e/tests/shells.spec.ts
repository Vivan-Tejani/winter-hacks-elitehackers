import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './a11y.js';

const overflows = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test('landing page explains the product and leads to sign-in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('The grain still gets home');
  await expectAccessible(page, 'landing page');
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await overflows(page)).toBe(false);
  await page.getByRole('link', { name: 'Staff sign-in' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expectAccessible(page, 'role choice');
});

test('each role sees only its own work', async ({ page }) => {
  await page.goto('/staff');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();

  await page.getByRole('button', { name: 'Sign in as Coordinator' }).click();
  await expect(page.getByTestId('signed-in-role')).toHaveText('Coordinator');
  // Other browser tests can change live totals on the shared server.
  const pastLink = page.getByRole('link', { name: 'Cold wave closure, 5–9 January 2026' });
  const pastCampaign = page.getByRole('article').filter({ has: pastLink });
  await expect(pastCampaign.getByText(/^59 of 62 passes collected/)).toBeVisible();
  await pastLink.click();
  await expect(page.getByRole('heading', { name: '59 of 62 families collected' })).toBeVisible();
  await expect(page.getByText(/^59 pickups confirmed/)).toBeVisible();
  await expectAccessible(page, 'closed campaign');

  await page.goto('/staff/notices/new');
  await expect(page.getByRole('heading', { name: 'Upload closure notice' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in as Operator' }).click();
  await expect(page.getByRole('alert')).toContainText('Only a school coordinator');

  await page.goto('/staff/campaigns/missing');
  await expect(page.getByRole('alert')).toContainText('Campaign not found');
  await page.getByRole('link', { name: 'Back to campaigns' }).click();
  await expect(page.getByRole('heading', { name: 'Campaigns' })).toBeVisible();
});

test('anyone can open and hear the sample pass from the landing page', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await page.getByRole('link', { name: 'Try a sample pass' }).click();
  await expect(page.getByText(/This is a sample pass/)).toBeVisible();
  await expect(page.getByText('300 g', { exact: true })).toBeVisible();
  await expectAccessible(page, 'sample pass');

  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await expect(page.getByText(/यह नमूना पास है/)).toBeVisible();
  expect(await overflows(page)).toBe(false);

  const recording = page.waitForResponse(/sample-pass-hindi\.mp3/);
  await page.getByRole('button', { name: 'हिन्दी ऑडियो चलाएं' }).click();
  expect((await recording).headers()['content-type']).toContain('audio');
  await expect.poll(() => page.locator('audio').evaluate(audio => (audio as HTMLAudioElement).currentTime)).toBeGreaterThan(0);
});

test('family pass handles missing and broken links in both languages at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/pass');
  await expect(page.getByRole('heading', { name: 'Food pickup pass' })).toBeVisible();
  await expect(page.getByText(/Open the link your school sent you/)).toBeVisible();
  expect(await overflows(page)).toBe(false);

  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await expect(page.getByRole('heading', { name: 'राशन पिकअप पास' })).toBeVisible();

  await page.goto('/pass#tampered-token');
  await expect(page.getByText(/पास उपलब्ध नहीं है|Pass unavailable/)).toBeVisible();
  await expectAccessible(page, 'unavailable pass');
});
