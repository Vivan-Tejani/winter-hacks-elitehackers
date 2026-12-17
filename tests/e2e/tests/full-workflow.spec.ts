import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

function makeFakePdfBuffer(content: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n100 0 obj\n<< /Type /Pages /Count 1 >>\nendobj\n1 0 obj\n<< /Type /Page >>\nendobj\n${content}\n%%EOF`,
    'utf8',
  );
}

test('full end-to-end PoshanPass pipeline in browser', async ({ page }) => {
  const bilingualNotice = readFileSync(
    resolve(import.meta.dirname, '../../../fixtures/notices/winter-closure-en-hi.txt'),
    'utf8',
  );

  // 1. Coordinator signs in and uploads closure notice
  await page.goto('/staff');
  await page.getByRole('button', { name: 'Sign in as COORDINATOR' }).click();
  await expect(page.getByTestId('signed-in-role')).toHaveText('COORDINATOR');

  await page.getByRole('link', { name: 'Upload closure notice' }).click();
  await page.locator('#notice-file').setInputFiles({
    name: 'winter-closure.pdf',
    mimeType: 'application/pdf',
    buffer: makeFakePdfBuffer(bilingualNotice),
  });
  await page.getByRole('button', { name: 'Upload and extract fields' }).click();

  await expect(page.getByText('Notice ID: notice-')).toBeVisible();
  await expect(page.locator('#notice-ref')).toHaveValue('DEMO/WINTER/CLOSURE/2026-01');
  await page.getByRole('button', { name: 'Confirm verified notice' }).click();
  await expect(page.getByText(/Closure notice confirmed/)).toBeVisible();

  // 2. Coordinator creates separate approval order and campaign draft
  await page.goto('/staff/campaigns/new');
  await page.locator('#approval-file').setInputFiles({
    name: 'approval-order.pdf',
    mimeType: 'application/pdf',
    buffer: makeFakePdfBuffer('District Administration Approval Order DEMO/FSA/ORDER/2026-09'),
  });
  await page.getByRole('button', { name: 'Attach approval order' }).click();
  await expect(page.getByText(/Attached approval order DEMO\/FSA\/ORDER\/2026-09/)).toBeVisible();

  await page.getByRole('button', { name: 'Create campaign draft' }).click();
  await expect(page).toHaveURL(/\/staff\/campaigns\/camp-/);
  await expect(page.getByText(/DRAFT · v1/)).toBeVisible();
  await expect(page.getByText(/7 students, 2550 g/)).toBeVisible();

  const campaignUrl = page.url();
  const campaignId = campaignUrl.split('/').pop()!;

  // 3. Coordinator submits draft
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByText(/IN_REVIEW · v2/)).toBeVisible();

  // 4. Approver signs in, verifies separate approval, and approves + reserves dates
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in as APPROVER' }).click();
  await expect(page.getByTestId('signed-in-role')).toHaveText('APPROVER');

  await page.getByRole('button', { name: 'Verify approval order' }).click();
  await expect(page.getByText(/Status: VERIFIED/)).toBeVisible();

  await page.getByRole('button', { name: 'Approve & reserve dates' }).click();
  await expect(page.getByText(/APPROVED · v3/)).toBeVisible();

  // 5. Coordinator publishes all 7 passes
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in as COORDINATOR' }).click();

  await page.getByRole('button', { name: 'Publish all passes' }).click();
  await expect(page.getByText(/PUBLISHED · v4/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Demo delivery previews (7)' })).toBeVisible();

  const firstPreviewCard = page.locator('article').filter({ hasText: 'SYN-BV-001' });
  const groupedCode = (await firstPreviewCard.locator('code').textContent()) ?? '';
  const passHref = (await firstPreviewCard.getByRole('link', { name: 'Open mobile pass preview' }).getAttribute('href')) ?? '';
  expect(passHref).toMatch(/^\/pass#/);

  // 6. Open mobile pass signed out at 360px, toggle Hindi, and load Hindi audio
  const familyContext = await page.context().browser()!.newContext({
    viewport: { width: 360, height: 740 },
  });
  const familyPage = await familyContext.newPage();
  await familyPage.goto(`http://127.0.0.1:4173${passHref}`);
  await expect(familyPage.getByText('Ready for pickup')).toBeVisible();
  await expect(familyPage.getByText('300 g', { exact: true })).toBeVisible();
  await expect(familyPage.getByText(groupedCode, { exact: true })).toBeVisible();

  const hasOverflow = await familyPage.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasOverflow).toBe(false);

  await familyPage.getByRole('button', { name: 'हिन्दी' }).click();
  await expect(familyPage.getByText('पिकअप के लिए तैयार')).toBeVisible();
  await familyPage.getByRole('button', { name: 'हिन्दी ऑडियो चलाएं' }).click();
  await expect(familyPage.locator('audio')).toHaveAttribute('src', /\/v1\/local-audio\/.*\.mp3$/);
  await familyContext.close();

  // 7. Operator signs in, checks code, confirms handover, and sees duplicate blocked
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in as OPERATOR' }).click();
  await page.goto(`/staff/campaigns/${encodeURIComponent(campaignId)}/pickup`);

  await page.locator('#pickup-code-input').fill(groupedCode);
  await page.getByRole('button', { name: 'Check code' }).click();
  await expect(page.getByText('SYN-BV-001 · 300 g')).toBeVisible();

  await page.getByRole('button', { name: 'Confirm pickup (300 g)' }).click();
  await expect(page.getByText('Handover Confirmed')).toBeVisible();

  // Re-checking the same code shows COLLECTED and no redeem button
  await page.getByRole('button', { name: 'Check code' }).click();
  await expect(page.getByText('COLLECTED')).toBeVisible();
  await expect(page.getByRole('button', { name: /Confirm pickup/ })).toHaveCount(0);

  // 8. Coordinator inspects reconciled report and downloads CSV
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in as COORDINATOR' }).click();
  await page.goto(`/staff/campaigns/${encodeURIComponent(campaignId)}`);

  await expect(page.getByText(/Issued: 7 · Collected: 1 · Uncollected: 6/)).toBeVisible();
  await expect(page.getByText(/Collected grain: 300 g/)).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV report' }).click();
  const download = await downloadPromise;
  const csvPath = await download.path();
  const csvText = readFileSync(csvPath!, 'utf8');
  expect(csvText).toContain('"SYN-BV-001"');
  expect(csvText).toContain('"COLLECTED"');
  expect(csvText).not.toContain(groupedCode.replace(/\s+/g, ''));
});
