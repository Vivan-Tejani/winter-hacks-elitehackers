import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const noticeText = readFileSync(
  resolve(import.meta.dirname, '../../../fixtures/chandanpur/closure-notice.txt'),
  'utf8',
);
const pdf = (name: string, text: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n${text}\n%%EOF`, 'utf8'),
});

async function switchTo(page: Page, role: string) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: `Sign in as ${role}` }).click();
}

test('approver views both documents and returns a draft, then the coordinator edits it', async ({ page }) => {
  await page.goto('/staff');
  await page.getByRole('button', { name: 'Sign in as Coordinator' }).click();
  await page.getByRole('link', { name: 'Upload closure notice' }).click();
  await page.locator('#notice-file').setInputFiles(pdf('notice.pdf', noticeText));
  await page.getByRole('button', { name: 'Upload and read' }).click();
  await expect(page.locator('iframe[title="closure notice"]')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm details' }).click();
  await expect(page.getByText(/Closure notice confirmed/)).toBeVisible();

  await page.goto('/staff/campaigns/new');
  await page.locator('#approval-file').setInputFiles(pdf('order.pdf', 'Approval for review test'));
  await page.locator('#approval-issuer').fill('District Collector');
  await page.locator('#approval-ref').fill('CHD/TEST/1');
  await page.getByRole('button', { name: 'Attach order' }).click();
  await expect(page.getByText(/Order .* attached/)).toBeVisible();
  await page.locator('#draft-start').fill('2027-01-05T09:00');
  await page.locator('#draft-end').fill('2027-01-05T13:00');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByTestId('plan-grain')).toHaveText('21.6 kg');
  await expect(page.getByText('5 January 2027, 9:00 am to 1:00 pm IST')).toBeVisible();
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByTestId('campaign-state')).toHaveText('In review');

  // The approver opens each source; the link serves the uploaded file itself
  await switchTo(page, 'Approver');
  for (const [label, content] of [
    ['closure notice', 'CHD/EDU/2026-27/418'],
    ['approval order', 'Approval for review test'],
  ] as const) {
    await page.getByRole('button', { name: `View ${label}` }).click();
    const src = await page.locator(`iframe[title="${label}"]`).getAttribute('src');
    const file = await page.request.get(src!);
    expect(file.headers()['content-type']).toBe('application/pdf');
    expect(await file.text()).toContain(content);
  }
  await page.locator('#review-reason').fill('Remove 23 December');
  await page.getByRole('button', { name: 'Return draft' }).click();
  await expect(page.getByTestId('campaign-state')).toHaveText('Draft');

  // The coordinator sees why, edits the same campaign, and resubmits
  await switchTo(page, 'Coordinator');
  await expect(page.getByText('Returned by the approver: Remove 23 December')).toBeVisible();
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await expect(page.locator('#draft-start')).toHaveValue('2027-01-05T09:00');
  await page.getByRole('button', { name: /^Remove .*23 December 2026/ }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByTestId('campaign-state')).toHaveText('Draft');
  await expect(page.getByTestId('plan-grain')).toHaveText('14.4 kg');

  // A date can be added back with the date picker
  await page.getByRole('button', { name: 'Edit draft' }).click();
  await page.locator('#draft-dates').fill('2026-12-23');
  await page.getByRole('button', { name: 'Add date' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByTestId('campaign-state')).toHaveText('Draft');
  await expect(page.getByTestId('plan-grain')).toHaveText('21.6 kg');
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.getByTestId('campaign-state')).toHaveText('In review');
});
