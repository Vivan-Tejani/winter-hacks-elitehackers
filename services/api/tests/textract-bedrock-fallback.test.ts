import { describe, expect, it, vi } from 'vitest';
import { AwsTextractStarter } from '../src/adapters/awsAdapters.js';
import { MemoryPoshanPassRepository } from '../src/repos/memoryRepo.js';

describe('AwsTextractStarter with Bedrock OCR fallback', () => {
  it('uses Textract directly when StartDocumentTextDetection succeeds', async () => {
    const repo = new MemoryPoshanPassRepository();

    const textractSend = vi.fn().mockResolvedValue({ JobId: 'tx-job-123' });
    const bedrockSend = vi.fn();

    const starter = new AwsTextractStarter(
      'docs-bucket',
      'arn:aws:sns:ap-south-1:000:topic',
      'arn:aws:iam::000:role/textract',
      { send: textractSend } as never,
      { repo, bedrock: { send: bedrockSend } as never },
    );

    const res = await starter.startTextDetection({
      key: 'notices/n1.pdf',
      versionId: 'v1',
      attempt: { schoolId: 'school-1', noticeId: 'n1', attemptId: 'att-1' },
    });

    expect(res).toEqual({ jobId: 'tx-job-123' });
    expect(textractSend).toHaveBeenCalledTimes(1);
    expect(bedrockSend).not.toHaveBeenCalled();
  });

  it('falls back to Bedrock OCR when Textract throws SubscriptionRequiredException', async () => {
    const repo = new MemoryPoshanPassRepository();

    const notice = {
      noticeId: 'notice-fb-1',
      schoolId: 'school-chandanpur',
      fileId: 'file-1',
      status: 'PENDING_OCR' as const,
      currentAttemptId: 'att-fb-1',
      createdAt: '2026-12-18T10:00:00.000Z',
      createdBySub: 'coord-1',
      updatedAt: '2026-12-18T10:00:00.000Z',
    };
    await repo.saveNoticeAndAttempt(notice, {
      attemptId: 'att-fb-1',
      noticeId: 'notice-fb-1',
      schoolId: 'school-chandanpur',
      status: 'PENDING',
      updatedAt: '2026-12-18T10:00:00.000Z',
    });

    const subError = new Error('The AWS Access Key Id needs a subscription for the service');
    subError.name = 'SubscriptionRequiredException';

    const textractSend = vi.fn().mockRejectedValue(subError);
    const pdfBytes = new TextEncoder().encode('%PDF-1.4 sample');
    const s3Send = vi.fn().mockResolvedValue({
      Body: { transformToByteArray: async () => pdfBytes },
    });
    const bedrockSend = vi.fn().mockResolvedValue({
      output: {
        message: {
          content: [
            {
              text: [
                'Office of the District Magistrate, Lucknow',
                'Order No: DM/2026/CW-19',
                'Schools closed due to cold wave on 21 December 2026 and 22 December 2026.',
                'Classes Bal Vatika to Class VIII.',
              ].join('\n'),
            },
          ],
        },
      },
    });

    const starter = new AwsTextractStarter(
      'docs-bucket',
      'arn:aws:sns:ap-south-1:000:topic',
      'arn:aws:iam::000:role/textract',
      { send: textractSend } as never,
      {
        repo,
        s3: { send: s3Send } as never,
        bedrock: { send: bedrockSend } as never,
        modelId: 'apac.amazon.nova-lite-v1:0',
      },
    );

    const res = await starter.startTextDetection({
      key: 'notices/n1.pdf',
      versionId: 'v1',
      attempt: { schoolId: 'school-chandanpur', noticeId: 'notice-fb-1', attemptId: 'att-fb-1' },
    });

    expect(res.jobId).toMatch(/^bedrock-/);
    expect(s3Send).toHaveBeenCalledTimes(1);
    expect(bedrockSend).toHaveBeenCalledTimes(1);

    const updatedAttempt = await repo.getOcrAttempt('school-chandanpur', 'notice-fb-1', 'att-fb-1');
    expect(updatedAttempt?.status).toBe('SUCCEEDED');

    const updatedNotice = await repo.getNotice('school-chandanpur', 'notice-fb-1');
    expect(updatedNotice?.status).toBe('OCR_READY');
    expect(updatedNotice?.suggestions?.closureCause).toBe('COLD_WAVE');
    expect(updatedNotice?.suggestions?.suggestedDates).toEqual(['2026-12-21', '2026-12-22']);
  });

  it('rethrows non-subscription Textract errors without calling Bedrock', async () => {
    const repo = new MemoryPoshanPassRepository();
    const invalidErr = new Error('Bad S3 object');
    invalidErr.name = 'InvalidS3ObjectException';

    const textractSend = vi.fn().mockRejectedValue(invalidErr);
    const bedrockSend = vi.fn();

    const starter = new AwsTextractStarter(
      'docs-bucket',
      'arn:aws:sns:ap-south-1:000:topic',
      'arn:aws:iam::000:role/textract',
      { send: textractSend } as never,
      { repo, bedrock: { send: bedrockSend } as never },
    );

    await expect(
      starter.startTextDetection({
        key: 'notices/n1.pdf',
        versionId: 'v1',
        attempt: { schoolId: 'school-1', noticeId: 'n1', attemptId: 'att-1' },
      }),
    ).rejects.toThrow('Bad S3 object');
    expect(bedrockSend).not.toHaveBeenCalled();
  });
});
