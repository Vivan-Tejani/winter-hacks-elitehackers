import type { AllowedContentType } from '../files/validator.js';

export interface PresignedUploadPost {
  uploadUrl: string;
  fields: Record<string, string>;
}

export interface PinnedObjectMetadata {
  sizeBytes: number;
  s3VersionId: string;
  bytes: Uint8Array;
}

export interface DocumentStoragePort {
  createPresignedUpload(params: {
    key: string;
    contentType: AllowedContentType;
    maxBytes: number;
  }): Promise<PresignedUploadPost>;
  inspectAndPinObject(params: { key: string }): Promise<PinnedObjectMetadata>;
  createPresignedPreviewUrl(params: {
    key: string;
    versionId: string;
  }): Promise<{ previewUrl: string; expiresAt: string }>;
}

export interface TextractStarterPort {
  startTextDetection(params: {
    key: string;
    versionId: string;
    attempt: { schoolId: string; noticeId: string; attemptId: string };
  }): Promise<{ jobId: string }>;
}

export interface TokenSecretPort {
  getSigningSecret(): Promise<string>;
}

export interface AudioSynthesisResult {
  audioUrl: string;
  expiresAt: string;
  voiceId: 'Kajal' | 'Aditi';
  cacheHit: boolean;
}

export interface AudioSynthesisPort {
  synthesizeHindiSpeech(params: {
    templateVersion: string;
    text: string;
  }): Promise<AudioSynthesisResult>;
}
