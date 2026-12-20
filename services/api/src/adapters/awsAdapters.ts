import { createHash, randomUUID } from 'node:crypto';
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StartDocumentTextDetectionCommand, TextractClient } from '@aws-sdk/client-textract';
import { DomainError } from '@poshanpass/domain';
import { extractNoticeSuggestions } from '@poshanpass/ocr';
import { MAX_UPLOAD_BYTES, type AllowedContentType } from '../files/validator.js';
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

export class S3DocumentStorage implements DocumentStoragePort {
  constructor(
    private readonly bucketName: string,
    private readonly s3: S3Client = new S3Client({}),
  ) {}

  async createPresignedUpload(params: {
    key: string;
    contentType: AllowedContentType;
    maxBytes: number;
  }): Promise<PresignedUploadPost> {
    const { url, fields } = await createPresignedPost(this.s3, {
      Bucket: this.bucketName,
      Key: params.key,
      Conditions: [
        ['content-length-range', 1, Math.min(params.maxBytes, MAX_UPLOAD_BYTES)],
        ['eq', '$Content-Type', params.contentType],
      ],
      Fields: {
        'Content-Type': params.contentType,
      },
      Expires: 300,
    });
    return { uploadUrl: url, fields };
  }

  async inspectAndPinObject(params: { key: string }): Promise<PinnedObjectMetadata> {
    const head = await this.s3.send(
      new HeadObjectCommand({
        Bucket: this.bucketName,
        Key: params.key,
      }),
    );

    const versionId = head.VersionId;
    if (!versionId) {
      throw new DomainError('VALIDATION_ERROR', 'Bucket versioning did not return a versionId.');
    }
    const contentLength = head.ContentLength ?? 0;
    if (contentLength > MAX_UPLOAD_BYTES) {
      throw new DomainError('VALIDATION_ERROR', 'Uploaded object exceeds 10 MB ceiling.');
    }

    const obj = await this.s3.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: params.key,
        VersionId: versionId,
      }),
    );
    const bytes = obj.Body ? await obj.Body.transformToByteArray() : new Uint8Array();
    return {
      sizeBytes: bytes.byteLength,
      s3VersionId: versionId,
      bytes,
    };
  }

  async createPresignedPreviewUrl(params: {
    key: string;
    versionId: string;
  }): Promise<{ previewUrl: string; expiresAt: string }> {
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: params.key,
      VersionId: params.versionId,
    });
    const previewUrl = await getSignedUrl(this.s3, command, { expiresIn: 300 });
    const expiresAt = new Date(Date.now() + 300_000).toISOString();
    return { previewUrl, expiresAt };
  }
}

export interface BedrockOcrFallback {
  repo: PoshanPassRepository;
  s3?: S3Client;
  bedrock?: BedrockRuntimeClient;
  modelId?: string;
}

const DEFAULT_BEDROCK_OCR_MODEL_ID = 'apac.amazon.nova-lite-v1:0';
// Naming Punjabi here made Nova Lite copy Hindi notices out in Gurmukhi letters.
const TRANSCRIBE_PROMPT =
  'Transcribe all visible text in this school closure notice verbatim, line by line, including dates, order numbers, and the issuing authority. Copy each word in the same script that is printed on the page. Do not translate, transliterate, or add anything. Output only the transcribed lines.';
/** Sent once when the first reading comes back in Gurmukhi, which may really be Hindi. */
const CHECK_SCRIPT_PROMPT =
  'Look closely at the letters in this school closure notice. Hindi is printed in Devanagari, for example: कार्यालय, आदेश, दिनांक. Punjabi is printed in Gurmukhi, for example: ਦਫ਼ਤਰ, ਹੁਕਮ, ਮਿਤੀ. Transcribe all visible text verbatim, line by line, in the script that is really printed on the page. Do not translate or transliterate. Output only the transcribed lines.';
const CHECK_SCRIPT_TIMEOUT_MS = 12_000;
const BEDROCK_FALLBACK_ERROR_NAMES = new Set([
  'SubscriptionRequiredException',
  'AccessDeniedException',
]);

function detectBedrockDocumentFormat(bytes: Uint8Array): 'pdf' | 'png' | 'jpeg' {
  if (bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('ascii') === '%PDF-') {
    return 'pdf';
  }
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  return 'jpeg';
}

export class AwsTextractStarter implements TextractStarterPort {
  constructor(
    private readonly bucketName: string,
    private readonly snsTopicArn: string,
    private readonly roleArn: string,
    private readonly textract: TextractClient = new TextractClient({}),
    private readonly fallback?: BedrockOcrFallback,
  ) {}

  async startTextDetection(params: {
    key: string;
    versionId: string;
    attempt: { schoolId: string; noticeId: string; attemptId: string };
  }): Promise<{ jobId: string }> {
    try {
      const res = await this.textract.send(
        new StartDocumentTextDetectionCommand({
          DocumentLocation: {
            S3Object: {
              Bucket: this.bucketName,
              Name: params.key,
              Version: params.versionId,
            },
          },
          // Textract allows 64 characters from [a-zA-Z0-9_.:-] here, so only the attempt ID fits.
          ClientRequestToken: params.attempt.attemptId,
          JobTag: params.attempt.attemptId,
          NotificationChannel: {
            RoleArn: this.roleArn,
            SNSTopicArn: this.snsTopicArn,
          },
        }),
      );
      return { jobId: res.JobId ?? randomUUID() };
    } catch (err) {
      const errorName = err instanceof Error ? err.name : 'UnknownError';
      if (this.fallback && BEDROCK_FALLBACK_ERROR_NAMES.has(errorName)) {
        console.warn(`Textract unavailable (${errorName}); falling back to Bedrock OCR.`);
        return this.runBedrockFallback(params, this.fallback);
      }
      throw err;
    }
  }

  private async runBedrockFallback(
    params: {
      key: string;
      versionId: string;
      attempt: { schoolId: string; noticeId: string; attemptId: string };
    },
    fallback: BedrockOcrFallback,
  ): Promise<{ jobId: string }> {
    const s3 = fallback.s3 ?? new S3Client({});
    const bedrock = fallback.bedrock ?? new BedrockRuntimeClient({});
    const modelId = fallback.modelId ?? DEFAULT_BEDROCK_OCR_MODEL_ID;

    const obj = await s3.send(
      new GetObjectCommand({
        Bucket: this.bucketName,
        Key: params.key,
        VersionId: params.versionId,
      }),
    );
    if (!obj.Body) {
      throw new Error('Empty document body in S3 for Bedrock OCR fallback.');
    }

    const bytes = await obj.Body.transformToByteArray();
    const format = detectBedrockDocumentFormat(bytes);
    const mediaBlock =
      format === 'pdf'
        ? { document: { format: 'pdf' as const, name: 'notice', source: { bytes } } }
        : { image: { format, source: { bytes } } };

    const read = async (promptText: string, abortSignal?: AbortSignal) => {
      const response = await bedrock.send(
        new ConverseCommand({
          modelId,
          messages: [
            {
              role: 'user',
              content: [mediaBlock, { text: promptText }],
            },
          ],
          inferenceConfig: {
            maxTokens: 2048,
            temperature: 0,
          },
        }),
        ...(abortSignal ? [{ abortSignal }] : []),
      );
      const text = (response.output?.message?.content ?? [])
        .map((part) => ('text' in part && typeof part.text === 'string' ? part.text : ''))
        .join('\n');
      return extractNoticeSuggestions(text.split(/\r?\n/));
    };

    let suggestions = await read(TRANSCRIBE_PROMPT);
    if (suggestions.script === 'GURMUKHI') {
      try {
        const second = await read(CHECK_SCRIPT_PROMPT, AbortSignal.timeout(CHECK_SCRIPT_TIMEOUT_MS));
        if (second.script === 'HINDI' || second.script === 'MIXED') suggestions = second;
      } catch (err) {
        // The first reading still stands: staff are asked to type the fields in.
        console.warn('Second Bedrock reading failed.', err instanceof Error ? err.name : err);
      }
    }
    const jobId = `bedrock-${randomUUID().slice(0, 8)}`;

    await fallback.repo.applyOcrResult({
      ...params.attempt,
      jobId,
      status: 'SUCCEEDED',
      suggestions,
      nowUtc: new Date().toISOString(),
    });

    return { jobId };
  }
}

/**
 * Reads and caches the Secrets Manager signing key strictly in Lambda memory.
 */
export class SecretsManagerTokenSecret implements TokenSecretPort {
  private cachedSecret: string | null = null;

  constructor(
    private readonly secretArn: string,
    private readonly sm: SecretsManagerClient = new SecretsManagerClient({}),
  ) {}

  async getSigningSecret(): Promise<string> {
    if (this.cachedSecret) {
      return this.cachedSecret;
    }
    const res = await this.sm.send(new GetSecretValueCommand({ SecretId: this.secretArn }));
    if (!res.SecretString) {
      throw new Error('Secrets Manager secret string is empty');
    }
    this.cachedSecret = res.SecretString;
    return this.cachedSecret;
  }
}

export class PollyS3AudioSynthesis implements AudioSynthesisPort {
  constructor(
    private readonly audioBucket: string,
    private readonly preferredVoice: 'Kajal' | 'Aditi' = 'Kajal',
    private readonly fallbackVoice: 'Kajal' | 'Aditi' = 'Aditi',
    private readonly polly: PollyClient = new PollyClient({}),
    private readonly s3: S3Client = new S3Client({}),
  ) {}

  async synthesizeHindiSpeech(params: {
    templateVersion: string;
    text: string;
  }): Promise<AudioSynthesisResult> {
    const voiceId = this.preferredVoice;
    const engine = voiceId === 'Kajal' ? 'neural' : 'standard';

    const trySynthesize = async (chosenVoice: 'Kajal' | 'Aditi', chosenEngine: 'neural' | 'standard') => {
      const hash = createHash('sha256')
        .update(`${params.templateVersion}|${chosenVoice}|${chosenEngine}|${params.text}`)
        .digest('hex');
      const key = `audio/${hash}.mp3`;

      let cacheHit = false;
      try {
        await this.s3.send(new HeadObjectCommand({ Bucket: this.audioBucket, Key: key }));
        cacheHit = true;
      } catch {
        const speech = await this.polly.send(
          new SynthesizeSpeechCommand({
            LanguageCode: 'hi-IN',
            VoiceId: chosenVoice,
            Engine: chosenEngine,
            OutputFormat: 'mp3',
            Text: params.text,
          }),
        );
        const bytes = speech.AudioStream ? await speech.AudioStream.transformToByteArray() : new Uint8Array();
        await this.s3.send(
          new PutObjectCommand({
            Bucket: this.audioBucket,
            Key: key,
            Body: bytes,
            ContentType: 'audio/mpeg',
          }),
        );
      }

      const audioUrl = await getSignedUrl(
        this.s3,
        new GetObjectCommand({ Bucket: this.audioBucket, Key: key }),
        { expiresIn: 300 },
      );

      return {
        audioUrl,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        voiceId: chosenVoice,
        cacheHit,
      };
    };

    try {
      return await trySynthesize(voiceId, engine);
    } catch (err) {
      if (voiceId !== this.fallbackVoice) {
        const fbEngine = this.fallbackVoice === 'Kajal' ? 'neural' : 'standard';
        return trySynthesize(this.fallbackVoice, fbEngine);
      }
      throw err;
    }
  }
}
