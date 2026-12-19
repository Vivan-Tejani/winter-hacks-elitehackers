import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './a11y.js';

const base = '/v1/schools/school-demo-01/follow-ups';
const firstHistory = '**' + base + '/stu-001';
const student = (page: Page, ref: string) => page.getByRole('button', { name: new RegExp(ref) });

async function signIn(page: Page, path = '/staff', role = 'Coordinator') {
  await page.goto(path);
  await page.getByRole('button', { name: 'Sign in as ' + role }).click();
}

test('coordinator reads the school summary, list and one history at a time', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes(base))
      requests.push(request.method() + ' ' + request.url().split(base)[1]);
  });
  await signIn(page);
  const summary = page.getByRole('region', { name: 'Missed pickups' });
  await expect(summary).toContainText('3 students missed a pickup');
  await expect(summary).toContainText(
    '1 student missed more than once · 4 uncollected passes · 1.7 kg',
  );
  await expectAccessible(page, 'campaigns with pickup summary');
  await summary.getByRole('link', { name: 'View students' }).click();
  await expect(page).toHaveURL(/\/staff\/follow-ups$/);
  const first = student(page, 'BV-01');
  await expect(first).toContainText('Repeat');
  await expect(first).toContainText('700 g');
  await expect(first).toContainText('10 Dec 2026');
  await expect(page.getByText('Repeat', { exact: true })).toHaveCount(1);
  expect(requests).toEqual(['GET ?view=summary', 'GET ']);
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-expanded', 'true');
  const history = page.getByRole('listitem');
  await expect(history).toHaveCount(2);
  await expect(history.first()).toContainText('5 January 2026, 10:00 am to 3:00 pm IST');
  await expect(history.first()).toContainText('5, 6, 7, 8, 9 January 2026');
  await expect(history.first()).toContainText('500 g');
  await expect(history.last()).toContainText('10, 11 December 2026');
  await expect(history.last()).toContainText('200 g');
  expect(requests.at(-1)).toBe('GET /stu-001');
  await page.setViewportSize({ width: 320, height: 740 });
  await expectAccessible(page, 'expanded phone history');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await first.press('Space');
  await expect(history).toHaveCount(0);
  for (const ref of ['BV-02', 'BV-03']) {
    await student(page, ref).click();
    await expect(
      page.getByRole('heading', { name: 'Missed pickup history · ' + ref }),
    ).toBeVisible();
    await expect(history).toHaveCount(1);
  }
  await page.getByRole('link', { name: 'Campaigns' }).click();
  await expect(page.getByText('120 of 124', { exact: true })).toBeVisible();
});

test('approver gets only counts and operator makes no follow-up request, even via a direct URL', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes(base)) requests.push(request.url().split(base)[1]!);
  });
  await signIn(page, '/staff', 'Approver');
  await expect(page.getByText('3 students missed a pickup')).toBeVisible();
  for (const role of ['Approver', 'Operator']) {
    if (role === 'Operator') {
      await page.getByRole('button', { name: 'Sign out' }).click();
      await signIn(page, '/staff', role);
      await expect(page.getByText(/No pickups are open|Open pickup station/).first()).toBeVisible();
      await expect(page.getByText('3 students missed a pickup')).toHaveCount(0);
    }
    await expect(page.getByRole('link', { name: /View students|Missed pickups/ })).toHaveCount(0);
    await page.goto('/staff/follow-ups');
    await expect(page.getByRole('alert')).toContainText('Only a school coordinator');
    await expect(student(page, 'BV-01')).toHaveCount(0);
  }
  expect(requests).toEqual(['?view=summary']);
});

test('switching rows cancels a slow history and sign-out clears all students', async ({ page }) => {
  const delayed = Promise.withResolvers<void>();
  await page.route(firstHistory, async (route) => {
    await delayed.promise;
    await route.continue();
  });
  await signIn(page, '/staff/follow-ups');
  await student(page, 'BV-01').click();
  await expect(page.getByText('Loading pickup history…')).toBeVisible();
  await student(page, 'BV-02').click();
  await expect(page.getByText('Missed pickup history · BV-02')).toBeVisible();
  delayed.resolve();
  await expect(student(page, 'BV-01')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText(/BV-0/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in as Approver' }).click();
  await expect(page.getByRole('alert')).toContainText('Only a school coordinator');
});

test('campaigns stay usable on summary failure and pending closures stay separate from zero misses', async ({
  page,
}) => {
  let count = 0;
  await page.route('**' + base + '?view=summary', async (route) => {
    count++;
    if (count === 1) return route.fulfill({ status: 503, json: {} });
    const response = await route.fetch();
    const report = await response.json();
    report.summary = {
      openStudents: 0,
      reviewedStudents: 0,
      overdueStudents: 0,
      openRepeatStudents: 0,
      closedCampaigns: count === 2 ? 0 : 1,
      awaitingClosureCount: 1,
      totalAffectedStudents: 0,
      repeatMissStudents: 0,
      totalMissedPickups: 0,
      totalUncollectedGrams: 0,
    };
    await route.fulfill({ response, json: report });
  });
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Past campaigns' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No closed campaigns yet.')).toBeVisible();
  await expect(page.getByText(/1 campaign is awaiting closure/)).toBeVisible();
  await page.reload();
  await expect(page.getByText('No missed pickups recorded.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'View students' })).toHaveCount(0);
});

test('rejects other schools and students, refreshes stale lists and clears records on lost access', async ({
  page,
}) => {
  await page.route(
    '**' + base,
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), schoolId: 'other' } });
    },
    { times: 1 },
  );
  await signIn(page, '/staff/follow-ups');
  const retry = page.getByRole('button', { name: 'Retry' });
  await retry.click();
  await page.route(
    firstHistory,
    async (route) => {
      const response = await route.fetch();
      const report = await response.json();
      report.student.studentId = 'other';
      await route.fulfill({ response, json: report });
    },
    { times: 1 },
  );
  await student(page, 'BV-01').click();
  await expect(page.getByRole('alert')).toContainText('Unable to load');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await page.route(firstHistory, (route) => route.fulfill({ status: 404, json: {} }), { times: 1 });
  await retry.click();
  await page.getByRole('button', { name: 'Refresh list' }).click();
  for (const status of [409, 403]) {
    await page.route(firstHistory, (route) => route.fulfill({ status, json: {} }), { times: 1 });
    await student(page, 'BV-01').click();
    await expect(page.getByRole('alert')).toContainText(
      status === 409 ? 'Pickup records don’t match' : 'do not have access',
    );
    await expect(student(page, 'BV-01')).toHaveCount(0);
    if (status === 409) await retry.click();
  }
});

test('coordinator logs contact, retries a lost response once and completes a review on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await signIn(page, '/staff/follow-ups');
  const row = student(page, 'BV-01');
  await row.press('Enter');
  const start = page.getByRole('button', { name: 'Start follow-up' });
  const url = firstHistory + '/actions';
  await page.route(
    url,
    (route) => route.fulfill({ status: 409, json: { code: 'STALE_VERSION' } }),
    { times: 1 },
  );
  await start.click();
  await page.getByRole('button', { name: 'Refresh list' }).click();
  await row.click();
  await start.click();
  await expect(row).toContainText('In progress');
  const action = page.getByRole('combobox', { name: 'Action' });
  await action.selectOption('COMPLETE');
  await expect(page.getByRole('option', { name: 'Unable to reach' })).toBeDisabled();
  await action.selectOption('ATTEMPT');
  const keys: string[] = [];
  await page.route(url, async (route) => {
    keys.push(route.request().headers()['idempotency-key']!);
    const response = await route.fetch();
    if (keys.length === 1) return route.abort('failed');
    await route.fulfill({ response });
  });
  await page.getByRole('button', { name: 'Save follow-up' }).click();
  await page.getByRole('button', { name: 'Retry save' }).click();
  const activity = page.getByText('Contact attempted', { exact: true }).and(page.locator('strong'));
  await expect(activity).toHaveCount(1);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await page.reload();
  await row.click();
  await expect(activity).toHaveCount(1);
  await expectAccessible(page, 'follow-up form and activity');
  await action.selectOption('REACHED');
  await page.getByRole('combobox', { name: 'Reason' }).selectOption('TIMING');
  await page.getByRole('button', { name: 'Save follow-up' }).click();
  await expect(page.getByText(/Timing conflict · Next check/)).toBeVisible();
  await action.selectOption('COMPLETE');
  await page.getByRole('combobox', { name: 'Outcome' }).selectOption('GUIDANCE');
  await page.getByRole('button', { name: 'Complete review' }).click();
  await expect(page.getByText(/Collection totals are unchanged/)).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Needs follow-up · 2' })).toBeVisible();
  await page.getByRole('button', { name: 'Reviewed · 1' }).click();
  await row.click();
  await expect(page.getByText('Completed review · Guidance shared')).toBeVisible();
  await expect(start).toHaveCount(0);
  await page.getByRole('link', { name: 'Campaigns' }).click();
  await expect(page.getByText(/2 students need follow-up · 1 reviewed/)).toBeVisible();
  await expect(page.getByText(/4 uncollected passes · 1.7 kg/)).toBeVisible();
});

test('from a reminder to district approval and one verified recovery handover', async ({
  page,
  context,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const switchRole = async (role: string) => {
    await button('Sign out').click();
    await page.getByRole('button', { name: 'Sign in as ' + role }).click();
  };
  await signIn(page);
  await page.getByRole('link', { name: /Notifications/ }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  await expectAccessible(page, 'coordinator reminders');
  await page
    .getByRole('article')
    .filter({ hasText: 'BV-02' })
    .getByRole('link', { name: 'Open review' })
    .click();
  await button('Start follow-up').click();
  await page.getByRole('combobox', { name: 'Action' }).selectOption('COMPLETE');
  await page.getByRole('combobox', { name: 'Outcome' }).selectOption('REFERRED');
  await button('Complete review').click();
  await page.getByRole('button', { name: /Reviewed ·/ }).click();
  await student(page, 'BV-02').click();
  await button('Request recovery').click();
  await button('Use the sample recovery order').click();
  await expect(page.getByLabel('Order reference')).toHaveValue('DEMO-R-01');
  await button('Use a demo window open now').click();
  await page.setViewportSize({ width: 320, height: 740 });
  await expectAccessible(page, 'recovery request');
  expect(
    await page
      .locator('main input, main button')
      .evaluateAll((elements) =>
        elements.every((el) => el.getBoundingClientRect().right <= innerWidth),
      ),
  ).toBe(true);
  await button('Submit for recovery approval').click();
  await expect(page.getByText('Request sent for district approval.')).toBeVisible();
  await page.getByRole('link', { name: 'View recoveries' }).click();
  await switchRole('Approver');
  await expect(page.getByText('BV-02')).toHaveCount(0);
  await expect(button('Approve recovery')).toBeDisabled();
  await expectAccessible(page, 'recovery approval');
  await button('View recovery order').click();
  await expect(button('Hide recovery order')).toBeVisible();
  await page.getByRole('checkbox').check();
  await button('Approve recovery').click();
  await expect(page.getByText(/Recovery approved/)).toBeVisible();
  await page.getByRole('link', { name: 'Campaigns' }).click();
  await page.getByRole('link', { name: /District monitoring/ }).click();
  await expect(page.getByRole('heading', { name: 'District monitoring' })).toBeVisible();
  await expect(page.getByText(/BV-0/)).toHaveCount(0);
  await page.getByRole('link', { name: 'Campaigns' }).click();
  await page.getByRole('link', { name: /Recovery pickups/ }).click();
  await switchRole('Coordinator');
  await button('Prepare family pass').click();
  const href = await page.getByRole('link', { name: 'Open family pass' }).getAttribute('href');
  const share = new URL((await page.getByRole('link', { name: 'Share on WhatsApp' }).getAttribute('href'))!);
  expect(share.hostname).toBe('wa.me');
  expect(share.searchParams.get('text')).toContain(new URL(href!, page.url()).href);
  const family = await context.newPage();
  await family.goto(href!);
  await expect(family.getByText(/Recovery pickup ·/)).toBeVisible();
  const code = await family.getByText(/^\d{4} \d{3} \d{3}$/).innerText();
  await switchRole('Operator');
  await page.getByLabel('Recovery code').fill(code);
  await button('Check recovery code').click();
  await expect(page.getByText(/BV-02 · 500 g/)).toBeVisible();
  await expectAccessible(page, 'recovery pickup');
  await button('Confirm recovery handover').click();
  const receipt = page.getByRole('region', { name: 'Recovery receipt' }).locator('code');
  await expect(receipt).toHaveText(/^recovery-/);
  const receiptId = await receipt.innerText();
  await expect(button('Check recovery code')).toHaveCount(0);
  await family.reload();
  await expect(family.getByRole('status')).toHaveText('Collected');
  await expect(family.getByText(code, { exact: true })).toHaveCount(0);
  await switchRole('Coordinator');
  await page.goto('/staff/notifications');
  await button('SMS receipts').click();
  const sms = page.getByRole('region', { name: 'SMS receipts' });
  await expect(sms.getByRole('heading', { name: 'BV-02 · Recovery' })).toHaveCount(1);
  const preview = sms.locator('details').filter({ hasText: receiptId });
  await preview.locator('summary').click();
  await expect(preview).toContainText('500 ग्राम');
  await expect(preview).not.toContainText(code);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});
