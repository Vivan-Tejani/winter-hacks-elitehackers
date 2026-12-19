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

test('Back returns to the previous app screen or a safe starting page', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try a sample pass' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);

  await page.getByRole('link', { name: 'Staff sign-in' }).click();
  await page.getByRole('button', { name: 'Sign in as Coordinator' }).click();
  await page.getByRole('link', { name: 'Upload closure notice' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Campaigns', exact: true })).toBeVisible();

  const direct = await context.newPage();
  await direct.goto('/pass/sample');
  await direct.getByRole('button', { name: 'हिन्दी' }).click();
  await direct.getByRole('button', { name: 'वापस', exact: true }).click();
  await expect(direct).toHaveURL(/\/$/);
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
  const player = page.locator('audio');
  const slider = page.getByRole('slider', { name: 'ऑडियो की स्थिति' });
  await expect(slider).toBeVisible();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(1);
  await expect(slider).toHaveAttribute('aria-valuetext', /^0:0[1-9] \/ 0:2\d$/);
  expect(await overflows(page)).toBe(false);
  await expectAccessible(page, 'sample audio playing');

  await page.getByRole('button', { name: 'हिन्दी ऑडियो रोकें' }).click();
  await expect.poll(() => player.evaluate(audio => (audio as HTMLAudioElement).paused)).toBe(true);
  const box = (await slider.boundingBox())!;
  const startPercent = Number(await slider.inputValue()) / Number(await slider.getAttribute('max'));
  const thumbX = box.x + 8 + startPercent * (box.width - 16);
  await page.mouse.move(thumbX, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(12);
  await expect.poll(async () => {
    const elapsed = await player.evaluate(audio => (audio as HTMLAudioElement).currentTime);
    return Math.abs(elapsed - Number(await slider.inputValue()));
  }).toBeLessThan(0.15);

  const seekTime = Number(await slider.inputValue());
  await page.getByRole('button', { name: 'हिन्दी ऑडियो चलाएं' }).click();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(seekTime + 0.5);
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
