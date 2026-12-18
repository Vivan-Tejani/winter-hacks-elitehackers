import { expect, test } from '@playwright/test';
import { expectAccessible } from './a11y.js';

test('coordinator manages a masked SMS contact and can opt out on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/staff/notifications');
  await page.getByRole('button', { name: 'Sign in as Coordinator' }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('SMS receipts').click();
  await button('Guardian contacts').click();
  await page.getByRole('combobox', { name: 'Student', exact: true }).selectOption('stu-003');
  await page.getByLabel('Guardian mobile number').fill('9000000123');
  await page.getByLabel('SMS language').selectOption('en');
  await page.getByLabel(/guardian agreed/).check();
  await expectAccessible(page, 'SMS contact form');
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await button('Save contact').click();
  await expect(page.getByText('Contact saved for BV-03.')).toBeVisible();
  await button('Guardian contacts').click();
  await expect(page.getByRole('combobox', { name: 'Student', exact: true })).toContainText('••••••0123');
  await expect(page.getByLabel('SMS language')).toHaveValue('en');
  await button('Remove contact').click();
  await button('Confirm removal').click();
  await expect(page.getByText('Contact removed for BV-03.')).toBeVisible();
  await button('Show reminders').click();
  await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible();
});
