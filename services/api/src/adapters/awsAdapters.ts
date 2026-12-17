import { randomUUID } from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StartDocumentTextDetectionCommand, TextractClient } from '@aws-sdk/client-textract';
import { DomainError } from '@poshanpass/domain';
import { MAX_UPLOAD_BYTES, type AllowedContentType } from '../files/validator.js';
import type {
  DocumentStoragePort,
  PinnedObjectMetadata,
  PresignedUploadPost,
  TextractStarterPort,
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
    clientRequestToken: string;
    jobTag: string;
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
        ClientRequestToken: params.clientRequestToken,
        JobTag: params.jobTag,
        NotificationChannel: {
          RoleArn: this.roleArn,
          SNSTopicArn: this.snsTopicArn,
        },
      }),
    );
    return { jobId: res.JobId ?? randomUUID() };
  }
}
