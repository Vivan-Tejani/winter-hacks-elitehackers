import { randomUUID } from 'node:crypto';
import { DomainError } from '@poshanpass/domain';
import { extractNoticeSuggestions } from '@poshanpass/ocr';
import type { AllowedContentType } from '../files/validator.js';
import type { PoshanPassRepository } from '../repos/types.js';
import type {
  DocumentStoragePort,
  PinnedObjectMetadata,
  PresignedUploadPost,
  TextractStarterPort,
} from './ports.js';

/**
 * In-memory S3 simulation with immutable version IDs for local dev and automated tests.
 */
export class MemoryDocumentStorage implements DocumentStoragePort {
  private readonly objects = new Map<string, Array<{ versionId: string; bytes: Uint8Array }>>();

  putObject(key: string, bytes: Uint8Array): string {
    const versions = this.objects.get(key) ?? [];
    const versionId = `v${versions.length + 1}-${randomUUID().slice(0, 8)}`;
    versions.push({ versionId, bytes });
    this.objects.set(key, versions);
    return versionId;
  }

  async createPresignedUpload(params: {
    key: string;
    contentType: AllowedContentType;
    maxBytes: number;
  }): Promise<PresignedUploadPost> {
    return {
      uploadUrl: `/v1/local-upload/${encodeURIComponent(params.key)}`,
      fields: {
        key: params.key,
        'Content-Type': params.contentType,
      },
    };
  }

  async inspectAndPinObject(params: { key: string }): Promise<PinnedObjectMetadata> {
    const versions = this.objects.get(params.key);
    const latest = versions?.[versions.length - 1];
    if (!latest) {
      throw new DomainError('NOT_FOUND', 'Uploaded object not found in storage.');
    }
    return {
      sizeBytes: latest.bytes.byteLength,
      s3VersionId: latest.versionId,
      bytes: latest.bytes,
    };
  }

  async createPresignedPreviewUrl(params: {
    key: string;
    versionId: string;
  }): Promise<{ previewUrl: string; expiresAt: string }> {
    return {
      previewUrl: `/v1/local-preview?key=${encodeURIComponent(params.key)}&versionId=${encodeURIComponent(params.versionId)}`,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    };
  }
}

/**
 * Local Textract starter simulation that runs extractNoticeSuggestions on embedded text lines
 * when configured with a resolver, allowing offline testing of the full OCR pipeline.
 */
export class MemoryTextractStarter implements TextractStarterPort {
  constructor(
    private readonly repo?: PoshanPassRepository,
    private readonly storage?: MemoryDocumentStorage,
  ) {}

  async startTextDetection(params: {
    key: string;
    versionId: string;
    clientRequestToken: string;
    jobTag: string;
  }): Promise<{ jobId: string }> {
    const jobId = `local-tx-${randomUUID().slice(0, 8)}`;

    if (this.repo && this.storage) {
      const parts = params.jobTag.split('|');
      const [schoolId, noticeId, attemptId] = parts;
      if (schoolId && noticeId && attemptId) {
        const obj = await this.storage.inspectAndPinObject({ key: params.key }).catch(() => null);
        const rawText = obj ? Buffer.from(obj.bytes).toString('utf8') : '';
        const suggestions = extractNoticeSuggestions(rawText.split('\n'));
        await this.repo.applyOcrResult({
          schoolId,
          noticeId,
          attemptId,
          jobId,
          status: 'SUCCEEDED',
          suggestions,
          nowUtc: new Date().toISOString(),
        });
      }
    }

    return { jobId };
  }
}
