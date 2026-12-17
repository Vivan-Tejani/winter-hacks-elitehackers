import { expect, test } from '@playwright/test';

test.describe('Phase 1 route shells', () => {
  test('renders staff route shells and supports local role switching', async ({ page }) => {
    await page.goto('/staff');
    await expect(page.getByRole('heading', { name: 'Scoped campaigns' })).toBeVisible();

    await page.getByRole('button', { name: 'Sign in as COORDINATOR' }).click();
    await expect(page.getByTestId('signed-in-role')).toHaveText('COORDINATOR');

    await page.goto('/staff/notices/new');
    await expect(page.getByRole('heading', { name: 'Upload closure notice' })).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Sign in as OPERATOR' }).click();
    await expect(page.getByTestId('signed-in-role')).toHaveText('OPERATOR');
    await expect(page.getByRole('alert')).toContainText('only a school coordinator');

    await page.goto('/staff/campaigns/demo-1');
    await expect(page.getByRole('heading', { name: 'Campaign: demo-1' })).toBeVisible();

    await page.goto('/staff/campaigns/demo-1/pickup');
    await expect(page.getByRole('heading', { name: 'Pickup station — demo-1' })).toBeVisible();
  });

  test('renders family pass shell at 360px with Hindi toggle and no horizontal scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/pass');

    await expect(
      page.getByRole('heading', { name: 'PoshanPass — Family Pickup Pass' }),
    ).toBeVisible();
    await expect(page.getByText(/Open a signed family link/)).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    await page.getByRole('button', { name: 'हिन्दी' }).click();
    await expect(
      page.getByRole('heading', { name: 'पोषणपास — परिवार पिकअप पास' }),
    ).toBeVisible();

    await page.goto('/pass#tampered-token');
    await expect(page.getByText(/पास उपलब्ध नहीं है|Pass unavailable/)).toBeVisible();
  });
});
