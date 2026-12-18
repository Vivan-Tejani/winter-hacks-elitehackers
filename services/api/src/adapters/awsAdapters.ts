import { createHash, randomUUID } from 'node:crypto';
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StartDocumentTextDetectionCommand, TextractClient } from '@aws-sdk/client-textract';
import { DomainError } from '@poshanpass/domain';
import { MAX_UPLOAD_BYTES, type AllowedContentType } from '../files/validator.js';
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

export class AwsTextractStarter implements TextractStarterPort {
  constructor(
    private readonly bucketName: string,
    private readonly snsTopicArn: string,
    private readonly roleArn: string,
    private readonly textract: TextractClient = new TextractClient({}),
  ) {}

  async startTextDetection(params: {
    key: string;
    versionId: string;
    attempt: { schoolId: string; noticeId: string; attemptId: string };
  }): Promise<{ jobId: string }> {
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
