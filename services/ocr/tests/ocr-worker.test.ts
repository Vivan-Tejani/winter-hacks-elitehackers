import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SQSEvent } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  createOcrResultsHandler,
  extractNoticeSuggestions,
  type NoticeOcrStore,
  type OcrAttemptRecord,
} from '../src/index.js';

function makeSqsEvent(body: unknown, messageId = 'msg-1'): SQSEvent {
  return {
    Records: [
      {
        messageId,
        receiptHandle: 'rh-1',
        body: JSON.stringify(body),
        attributes: {
          ApproximateReceiveCount: '1',
          SentTimestamp: '1',
          SenderId: 'sns',
          ApproximateFirstReceiveTimestamp: '1',
        },
        messageAttributes: {},
        md5OfBody: 'md5',
        eventSource: 'aws:sqs',
        eventSourceARN: 'arn:aws:sqs:ap-south-1:123:q',
        awsRegion: 'ap-south-1',
      },
    ],
  };
}

describe('Phase 4 OCR extraction and SQS worker', () => {
  it('extracts issuer, order ref, dates, and bands from bilingual English/Hindi notice', () => {
    const text = readFileSync(
      resolve(import.meta.dirname, '../../../fixtures/notices/winter-closure-en-hi.txt'),
      'utf8',
    );
    const result = extractNoticeSuggestions(text.split('\n'));

    expect(result.script).toBe('MIXED');
    expect(result.requiresManualEntry).toBe(false);
    expect(result.issuer?.verified).toBe(false);
    expect(result.issuer?.value).toContain('DISTRICT EDUCATION OFFICER');
    expect(result.orderReference?.value).toBe('DEMO/WINTER/CLOSURE/2026-01');
    expect(result.suggestedDates).toEqual(['2026-01-19', '2026-01-20', '2026-01-21']);
    expect(result.coveredBands.value).toEqual(['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY']);
  });

  it('reads why the school closed, in English or Hindi', () => {
    const cause = (line: string) =>
      extractNoticeSuggestions(['Office of the District Education Officer', line]).closureCause;
    expect(cause('Closed due to cold wave and dense fog')).toBe('COLD_WAVE');
    expect(cause('घने कोहरे के कारण विद्यालय बंद रहेगा')).toBe('DENSE_FOG');
    expect(cause('Extension of winter holidays')).toBe('WINTER_BREAK');
    expect(cause('Closed for maintenance')).toBeUndefined();
  });

  it('reads a notice written only in Hindi', () => {
    const result = extractNoticeSuggestions([
      'कार्यालय जिला शिक्षा अधिकारी, चंदनपुर',
      'आदेश संख्या: CHD/EDU/2026-27/462 दिनांक: 20 दिसंबर 2026',
      'विषय: शीतलहर के कारण विद्यालय बंद रखने के संबंध में',
      'बाल वाटिका तथा कक्षा 1 से 8 तक के लिए निम्न तिथियों को बंद रहेंगे:',
      '6 जनवरी 2027',
      '7 जनवरी 2027',
    ]);
    expect(result.issuer?.value).toContain('जिला शिक्षा अधिकारी');
    expect(result.orderReference?.value).toBe('CHD/EDU/2026-27/462');
    expect(result.closureCause).toBe('COLD_WAVE');
    expect(result.suggestedDates).toEqual(['2027-01-06', '2027-01-07']);
    expect(result.coveredBands.value).toEqual(['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY']);
  });

  it('still finds Bal Vatika when its last letter is misread', () => {
    expect(
      extractNoticeSuggestions(['Closed for Bal Vatiks and Classes I to VIII']).coveredBands.value,
    ).toEqual(['BAL_VATIKA', 'PRIMARY', 'UPPER_PRIMARY']);
  });

  it('does not mistake the issue date of an order for a closure day', () => {
    const head = 'Office of the District Education Officer';
    const closed = 'Primary schools closed on 21 December 2026 and 22 December 2026.';
    const days = ['2026-12-21', '2026-12-22'];
    for (const lines of [
      [head, 'Order No: CHD/418', 'Date: 18 DEC 2026', closed],
      [head, 'Order No: CHD/418 Dated 18/12/2026', closed],
      [head, 'पत्रांक: CHD/418', 'दिनांक: १८ दिसंबर २०२६', closed],
    ]) {
      expect(extractNoticeSuggestions(lines).suggestedDates).toEqual(days);
    }
    // A closure day that happens to follow the word "date" is kept
    expect(
      extractNoticeSuggestions([head, 'Date of closure: 21 December 2026']).suggestedDates,
    ).toEqual(['2026-12-21']);
  });

  it('routes Gurmukhi, unreadable, and ambiguous notices to manual entry', () => {
    const gurmukhiText = readFileSync(
      resolve(import.meta.dirname, '../../../fixtures/notices/winter-closure-gurmukhi.txt'),
      'utf8',
    );
    const gurmukhi = extractNoticeSuggestions(gurmukhiText.split('\n'));
    expect(gurmukhi.script).toBe('GURMUKHI');
    expect(gurmukhi.requiresManualEntry).toBe(true);
    expect(gurmukhi.suggestedDates).toEqual([]);

    const blurry = extractNoticeSuggestions(['...', '12', '']);
    expect(blurry.script).toBe('UNREADABLE');
    expect(blurry.requiresManualEntry).toBe(true);

    const missingDate = extractNoticeSuggestions([
      'Office of the District Education Officer',
      'Order Ref: DEMO/2026/05',
      'Primary schools closed until further notice.',
    ]);
    expect(missingDate.requiresManualEntry).toBe(true);
    expect(missingDate.suggestedDates).toEqual([]);
  });

  it('handles JobTag before jobId is saved, duplicate callbacks, failed jobs, and late results after confirmation', async () => {
    let noticeStatus = 'PENDING_OCR';
    let currentAttemptId = 'att-1';
    let attempt: OcrAttemptRecord = {
      attemptId: 'att-1',
      schoolId: 'school-demo-01',
      noticeId: 'notice-1',
      // jobId intentionally absent when callback arrives early
      status: 'PENDING',
      updatedAt: '2026-12-18T00:00:00Z',
    };
    let savedCount = 0;

    const store: NoticeOcrStore = {
      async getAttemptByTag(tag) {
        if (tag !== 'att-1') return null;
        return { attempt, noticeStatus, currentAttemptId };
      },
      async saveOcrResult(params) {
        if (noticeStatus === 'CONFIRMED' || currentAttemptId !== params.attemptId || attempt.status !== 'PENDING') {
          return 'IGNORED_STALE_OR_CONFIRMED';
        }
        attempt = {
          ...attempt,
          status: params.status,
          jobId: params.jobId,
          updatedAt: params.nowUtc,
          ...(params.errorCode ? { errorCode: params.errorCode } : {}),
        };
        noticeStatus = params.status === 'SUCCEEDED' ? 'OCR_READY' : 'OCR_FAILED';
        savedCount += 1;
        return 'APPLIED';
      },
    };

    let readCalls = 0;
    const handler = createOcrResultsHandler({
      store,
      textract: {
        async readAllLines() {
          readCalls += 1;
          return [
            'Office of the District Education Officer',
            'Order Ref: DEMO/2026/09',
            'Closed on 19 January 2026 for Primary classes.',
          ];
        },
      },
      now: () => '2026-12-18T00:01:00Z',
    });

    const snsEvent = makeSqsEvent({
      JobId: 'tx-job-1',
      Status: 'SUCCEEDED',
      JobTag: 'att-1',
    });

    const res1 = await handler(snsEvent);
    expect(res1.batchItemFailures).toEqual([]);
    expect(noticeStatus).toBe('OCR_READY');
    expect(attempt.jobId).toBe('tx-job-1');
    expect(savedCount).toBe(1);
    expect(readCalls).toBe(1);

    // Duplicate callback is idempotent
    const res2 = await handler(snsEvent);
    expect(res2.batchItemFailures).toEqual([]);
    expect(savedCount).toBe(1);
    expect(readCalls).toBe(1);

    // Late callback after coordinator already confirmed a new attempt does not overwrite
    noticeStatus = 'CONFIRMED';
    currentAttemptId = 'att-2';
    attempt = { ...attempt, attemptId: 'att-2', status: 'PENDING' };
    const resLate = await handler(
      makeSqsEvent({
        JobId: 'tx-job-2',
        Status: 'SUCCEEDED',
        JobTag: 'att-1',
      }),
    );
    expect(resLate.batchItemFailures).toEqual([]);
    expect(noticeStatus).toBe('CONFIRMED');

    // Failed Textract job sets OCR_FAILED cleanly
    noticeStatus = 'PENDING_OCR';
    currentAttemptId = 'att-1';
    attempt = { ...attempt, attemptId: 'att-1', status: 'PENDING' };
    const resFail = await handler(
      makeSqsEvent({
        JobId: 'tx-job-fail',
        Status: 'FAILED',
        JobTag: 'att-1',
      }),
    );
    expect(resFail.batchItemFailures).toEqual([]);
    expect(noticeStatus).toBe('OCR_FAILED');
  });
});
