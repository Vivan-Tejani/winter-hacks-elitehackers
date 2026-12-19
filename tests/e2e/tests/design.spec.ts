import { expect, test } from '@playwright/test';

test('the pass stays readable on small phones and near the two-column breakpoint', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const code = page.getByText('2873 621 004', { exact: true });
  for (const width of [320, 390, 860, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(code).toBeVisible();
    expect(await code.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  }

  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole('link', { name: 'Try a sample pass' }).click();
  await page.getByRole('button', { name: 'हिन्दी' }).click();
  await expect(code).toBeVisible();
  expect(await code.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await expect(page.getByText('300 ग्राम', { exact: true })).toBeVisible();
});

test('winter motion respects pause across navigation, reload and reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const running = () =>
    page.evaluate(
      () =>
        document
          .getAnimations()
          .filter(
            (animation) => animation instanceof CSSAnimation && animation.playState === 'running',
          ).length,
    );
  await expect.poll(running).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Pause motion' }).click();
  await expect.poll(running).toBe(0);
  await page.getByRole('link', { name: 'Staff sign-in' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play motion' })).toBeVisible();
  await expect.poll(running).toBe(0);
  await page.getByRole('button', { name: 'Play motion' }).click();
  await expect.poll(running).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(running).toBe(0);
  await expect(page.getByRole('button', { name: 'Pause motion' })).toBeHidden();
});
