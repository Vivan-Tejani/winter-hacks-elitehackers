import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './a11y.js';

async function switchTo(page: Page, role: string) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: `Sign in as ${role}` }).click();
  await expect(page.getByTestId('signed-in-role')).toHaveText(role);
}

test('notice to pickup, using only the sample documents', async ({ page }) => {
  test.setTimeout(60_000);
  const state = page.getByTestId('campaign-state');

  // 1. Coordinator reads and confirms the closure notice
  await page.goto('/staff');
  await page.getByRole('button', { name: 'Sign in as Coordinator' }).click();
  await page.getByRole('link', { name: 'Upload closure notice' }).click();
  await page.getByRole('button', { name: 'Use the sample notice' }).click();
  await expect(page.getByText('sample-closure-notice.pdf')).toBeVisible();
  await page.getByRole('button', { name: 'Upload and read' }).click();
  await expect(page.locator('#notice-ref')).toHaveValue('CHD/EDU/2026-27/418');
  await expect(page.getByRole('button', { name: /^Remove .*December 2026/ })).toHaveCount(3);
  await expect(page.locator('#notice-cause')).toHaveValue('COLD_WAVE');
  await expectAccessible(page, 'notice review');
  await page.getByRole('button', { name: 'Confirm details' }).click();
  await expect(page.getByText('Closure notice confirmed.')).toBeVisible();

  // 2. Coordinator plans the campaign; dates carry over from the notice
  await page.getByRole('link', { name: 'Plan the campaign' }).click();
  await expect(page.getByRole('button', { name: /^Remove .*December 2026/ })).toHaveCount(3);
  await page.getByRole('button', { name: 'Use the sample order' }).click();
  await page.getByRole('button', { name: 'Attach order' }).click();
  await expect(page.getByText('Order CHD/FCS/2026-27/112 attached.')).toBeVisible();
  await expect(page.getByLabel('Pickup starts (IST)')).toHaveValue('');
  await page.getByRole('button', { name: 'Use a demo window open now' }).click();
  await expectAccessible(page, 'campaign plan');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(state).toHaveText('Draft');
  await expect(
    page.getByRole('heading', { name: 'Cold wave closure, 21–23 December 2026' }),
  ).toBeVisible();
  await expect(page.getByTestId('plan-students')).toHaveText('62');
  await expect(page.getByTestId('plan-grain')).toHaveText('21.6 kg');
  const campaignUrl = page.url();
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(state).toHaveText('In review');

  // 3. Approver verifies the separate order, then approves
  await switchTo(page, 'Approver');
  await expect(page.getByRole('button', { name: 'Approve and reserve dates' })).toHaveCount(0);
  await expectAccessible(page, 'approver review');
  await page.getByRole('button', { name: 'Verify approval order' }).click();
  await page.getByRole('button', { name: 'Approve and reserve dates' }).click();
  await expect(state).toHaveText('Approved');

  // 4. Coordinator publishes all 62 passes
  let failStockLoad = true;
  await page.route(/\/v1\/stock\?siteId=/, route => {
    if (failStockLoad && route.request().headers()['authorization'] === 'Bearer dev:demo-sub-coordinator-01') {
      failStockLoad = false;
      return route.abort();
    }
    return route.continue();
  });
  await switchTo(page, 'Coordinator');
  const stock = page.getByRole('region', { name: 'Foodgrain stock' });
  await expect(stock.getByRole('alert')).toHaveText('Stock totals could not be loaded.');
  await stock.getByRole('button', { name: 'Retry stock totals' }).click();
  await expect(stock.getByText('Ready', { exact: true })).toBeVisible();
  await expect(stock.getByRole('alert')).toHaveCount(0);
  const originalViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 740 });
  await stock.getByRole('button', { name: 'Record verified delivery' }).click();
  await stock.getByLabel('Grain received (grams)').fill('1500');
  await stock.getByLabel('Delivery reference').fill('E2E delivery note');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await stock.getByRole('button', { name: 'Save delivery' }).click();
  await expect(stock.getByRole('status')).toHaveText('Verified delivery recorded.');
  await page.setViewportSize(originalViewport);
  await page.getByRole('button', { name: 'Publish all passes' }).click();
  await expect(state).toHaveText('Published');
  await expect(page.getByRole('heading', { name: 'Family passes (62)' })).toBeVisible();
  await expectAccessible(page, 'published campaign');

  // Slips for families without a phone print on their own, without the app around them
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.print-slip')).toHaveCount(62);
  await expect(page.locator('.print-slip').first()).toBeVisible();
  await expect(page.locator('#root')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(page.locator('.print-slip').first()).toBeHidden();

  await page.getByLabel('Find a student or code').fill('vi-03');
  const card = page.getByRole('list', { name: 'Passes' }).getByRole('listitem').filter({
    hasText: /^VI-03/,
  });
  const code = (await card.locator('code').textContent()) ?? '';
  const passHref = (await card.getByRole('link', { name: /^Open/ }).getAttribute('href')) ?? '';
  const whatsApp = new URL(
    (await card.getByRole('link', { name: /^WhatsApp/ }).getAttribute('href')) ?? '',
  );
  expect(whatsApp.host).toBe('wa.me');
  expect(whatsApp.searchParams.get('text')).toContain(code);
  expect(whatsApp.searchParams.get('text')).toContain(passHref);
  expect(passHref).toMatch(/^\/pass#/);

  // 5. The family opens the pass signed out, on a small phone
  const familyContext = await page.context().browser()!.newContext({
    viewport: { width: 360, height: 740 },
  });
  const family = await familyContext.newPage();
  let familyOffline = true;
  await family.route('**/v1/family/pass', route => familyOffline ? route.abort() : route.continue());
  await family.goto(`http://127.0.0.1:4173${passHref}`);
  const retryPass = family.getByRole('button', { name: 'Retry loading pass' });
  await expect(retryPass).toBeVisible();
  await expect(family.getByText('Pass unavailable')).toHaveCount(0);
  familyOffline = false;
  await retryPass.click();
  await expect(family.getByText('Ready for pickup')).toBeVisible();
  await expect(family.getByText('450 g', { exact: true })).toBeVisible();
  await expect(family.getByText(code, { exact: true })).toBeVisible();
  expect(
    await family.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  await expectAccessible(family, 'family pass');
  await family.getByRole('button', { name: 'हिन्दी' }).click();
  await expect(family.getByText('पिकअप के लिए तैयार')).toBeVisible();
  await expect(family.getByText(/सुबह कोहरा हो सकता है/)).toBeVisible();
  const audioResponse = family.waitForResponse('**/v1/family/audio');
  await family.getByRole('button', { name: 'हिन्दी ऑडियो चलाएं' }).click();
  expect((await (await audioResponse).json()).audioUrl).toMatch(/\/v1\/local-audio\/.*\.mp3$/);

  // 6. Operator hands over the grain once
  await switchTo(page, 'Operator');
  await page.getByRole('link', { name: 'Open pickup station' }).click();
  await page.locator('#pickup-code-input').fill(code);
  await page.getByRole('button', { name: 'Check code' }).click();
  await expectAccessible(page, 'pickup check');
  // The counter loses the response after the API records the handover.
  await page.route('**/pickup/redeem', async (route) => {
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort();
  }, { times: 1 });
  await page.getByRole('button', { name: 'Confirm pickup (450 g)' }).click();
  const retryConfirmation = page.getByRole('button', { name: 'Retry confirmation' });
  await expect(retryConfirmation).toBeEnabled();
  await expect(page.locator('#pickup-code-input')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Confirm pickup/ })).toHaveCount(0);
  await retryConfirmation.click();
  await expect(page.getByRole('heading', { name: 'Original receipt recovered' })).toBeVisible();
  await expectAccessible(page, 'pickup receipt');

  await expect(page.getByTestId('pickup-tally')).toHaveText('1 of 62 families served');

  // The same code cannot be used again, and the family's phone updates by itself
  await page.getByRole('button', { name: 'Next family' }).click();
  await expect(page.locator('#pickup-code-input')).toBeFocused();
  await page.locator('#pickup-code-input').fill(code);
  await page.getByRole('button', { name: 'Check code' }).click();
  await expect(page.getByRole('heading', { name: 'Already collected' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Confirm pickup/ })).toHaveCount(0);
  await expect(family.getByText('खाद्यान्न प्राप्त हो चुका है')).toBeVisible({ timeout: 15_000 });
  await expect(family.getByText(code, { exact: true })).toHaveCount(0);
  await expect(family.getByText('कहाँ', { exact: true })).toHaveCount(0);
  await familyContext.close();

  // 7. The approver cannot close early; the coordinator's report reconciles
  await page.goto(campaignUrl);
  await switchTo(page, 'Approver');
  await expect(page.getByText(/You can close this campaign after/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close campaign' })).toHaveCount(0);

  await switchTo(page, 'Coordinator');
  await expect(page.getByRole('heading', { name: '1 of 62 families collected' })).toBeVisible();
  await expect(page.getByTestId('grain-collected')).toHaveText('450 g');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV report' }).click();
  const csv = readFileSync((await (await downloadPromise).path())!, 'utf8');
  expect(csv).toContain('"VI-03"');
  expect(csv).toContain('"COLLECTED"');
  expect(csv).not.toContain(code.replace(/\s+/g, ''));

  const currentTime = Date.now();
  await page.clock.setSystemTime(currentTime + 5 * 60 * 60_000);
  await page.reload();
  await expect(page.getByText(/pickup window has ended\. Use the campaign report/)).toBeVisible();
  await expect(page.getByRole('link', { name: /^WhatsApp/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Print .* slips/ })).toHaveCount(0);
  await page.clock.setSystemTime(currentTime);

  await page.goto('/staff/notifications');
  await page.getByRole('button', { name: 'SMS receipts' }).click();
  const sms = page.getByRole('region', { name: 'SMS receipts' });
  await expect(sms.getByRole('heading', { name: 'VI-03 · Pickup' })).toHaveCount(1);
  await sms.locator('details').filter({ hasText: '450 ग्राम' }).locator('summary').click();
  await expect(sms.getByText(/450 ग्राम अनाज का वितरण/)).toBeVisible();
  await expect(sms).not.toContainText(code);
  await expectAccessible(page, 'pickup SMS receipts');
});
