import { createHash, randomUUID } from 'node:crypto';
import { DomainError } from '@poshanpass/domain';
import { extractNoticeSuggestions } from '@poshanpass/ocr';
import type { AllowedContentType } from '../files/validator.js';
import type { PoshanPassRepository } from '../repos/types.js';
import type {
  AudioSynthesisPort,
  AudioSynthesisResult,
  DocumentStoragePort,
  PinnedObjectMetadata,
  PresignedUploadPost,
  TextractStarterPort,
  TokenSecretPort,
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

  getObject(key: string, versionId: string): Uint8Array | null {
    return this.objects.get(key)?.find((v) => v.versionId === versionId)?.bytes ?? null;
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

export class MemoryTokenSecret implements TokenSecretPort {
  constructor(private readonly secret = 'poshanpass-local-dev-signing-secret-do-not-use-in-prod') {}

  async getSigningSecret(): Promise<string> {
    return this.secret;
  }
}

export class MemoryAudioSynthesisAdapter implements AudioSynthesisPort {
  private readonly cache = new Set<string>();

  async synthesizeHindiSpeech(params: {
    templateVersion: string;
    text: string;
  }): Promise<AudioSynthesisResult> {
    const hash = createHash('sha256')
      .update(`${params.templateVersion}|Kajal|neural|${params.text}`)
      .digest('hex');
    const cacheHit = this.cache.has(hash);
    this.cache.add(hash);

    return {
      audioUrl: `/v1/local-audio/${hash}.mp3`,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      voiceId: 'Kajal',
      cacheHit,
    };
  }
}
