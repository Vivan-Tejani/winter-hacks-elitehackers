import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

test('late OCR suggestions appear without overwriting what the coordinator typed', async ({ page }) => {
  const text = readFileSync(
    resolve(import.meta.dirname, '../../../fixtures/notices/winter-closure-en-hi.txt'),
    'utf8',
  );

  // Behave like Textract: the start response has no suggestions, and the first check is still pending.
  const asPending = (body: { notice: Record<string, unknown> }) => {
    const { suggestions: _hidden, ...notice } = body.notice;
    return { ...body, notice: { ...notice, status: 'PENDING_OCR' } };
  };
  await page.route('**/v1/notices', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: asPending(await response.json()) });
  });
  let checks = 0;
  await page.route('**/v1/notices/*', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    checks += 1;
    const body = await response.json();
    await route.fulfill({ response, json: checks === 1 ? asPending(body) : body });
  });

  await page.goto('/staff');
  await page.getByRole('button', { name: 'Sign in as Coordinator' }).click();
  await page.getByRole('link', { name: 'Upload closure notice' }).click();
  await page.locator('#notice-file').setInputFiles({
    name: 'winter-closure.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n${text}\n%%EOF`, 'utf8'),
  });
  await page.getByRole('button', { name: 'Upload and read' }).click();

  await expect(page.getByText(/Still reading/)).toBeVisible();
  await page.locator('#notice-issuer').fill('Typed by coordinator');

  await expect(page.locator('#notice-ref')).toHaveValue('DEMO/WINTER/CLOSURE/2026-01', {
    timeout: 15_000,
  });
  expect(checks).toBe(2);
  await expect(page.locator('#notice-issuer')).toHaveValue('Typed by coordinator');
});
