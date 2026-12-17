import { DomainError } from '@poshanpass/domain';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PDF_PAGES = 10;

export const ALLOWED_CONTENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

export type AllowedContentType = (typeof ALLOWED_CONTENT_TYPES)[number];

function startsWithBytes(data: Uint8Array, prefix: readonly number[]): boolean {
  if (data.length < prefix.length) {
    return false;
  }
  for (let i = 0; i < prefix.length; i += 1) {
    if (data[i] !== prefix[i]) {
      return false;
    }
  }
  return true;
}

export function validatePdfStructure(bytes: Uint8Array): { pageCount: number } {
  const header = Buffer.from(bytes.subarray(0, 5)).toString('ascii');
  if (header !== '%PDF-') {
    throw new DomainError('VALIDATION_ERROR', 'File does not have a valid PDF header.', [
      { field: 'file', message: 'Invalid PDF signature.' },
    ]);
  }

  // Inspect PDF dictionary tokens in latin1 so binary streams stay intact
  const rawText = Buffer.from(bytes).toString('latin1');

  if (/\/Encrypt\b/.test(rawText)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      'Password-protected or encrypted PDFs are not supported.',
      [{ field: 'file', message: 'Upload an unencrypted PDF.' }],
    );
  }

  // Count leaf /Type /Page dictionaries (not /Type /Pages)
  const pageMatches = rawText.match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
  const pageCount = pageMatches.length;

  if (pageCount === 0) {
    throw new DomainError('VALIDATION_ERROR', 'PDF contains no readable pages.', [
      { field: 'file', message: 'PDF must contain at least 1 page.' },
    ]);
  }

  if (pageCount > MAX_PDF_PAGES) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `PDF exceeds maximum of ${MAX_PDF_PAGES} pages (found ${pageCount}).`,
      [{ field: 'file', message: `Maximum ${MAX_PDF_PAGES} pages allowed.` }],
    );
  }

  return { pageCount };
}

export function validateUploadedDocument(
  bytes: Uint8Array,
  expectedContentType: AllowedContentType,
): { sizeBytes: number; pageCount?: number } {
  if (bytes.byteLength === 0) {
    throw new DomainError('VALIDATION_ERROR', 'Uploaded file is empty.', [
      { field: 'file', message: 'File cannot be empty.' },
    ]);
  }

  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `Uploaded file exceeds 10 MB ceiling (${bytes.byteLength} bytes).`,
      [{ field: 'file', message: 'Maximum file size is 10 MB.' }],
    );
  }

  if (expectedContentType === 'application/pdf') {
    const { pageCount } = validatePdfStructure(bytes);
    return { sizeBytes: bytes.byteLength, pageCount };
  }

  if (expectedContentType === 'image/jpeg') {
    if (!startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
      throw new DomainError('VALIDATION_ERROR', 'File does not match JPEG magic bytes.', [
        { field: 'file', message: 'Invalid JPEG file.' },
      ]);
    }
    return { sizeBytes: bytes.byteLength };
  }

  if (expectedContentType === 'image/png') {
    if (!startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      throw new DomainError('VALIDATION_ERROR', 'File does not match PNG magic bytes.', [
        { field: 'file', message: 'Invalid PNG file.' },
      ]);
    }
    return { sizeBytes: bytes.byteLength };
  }

  throw new DomainError('VALIDATION_ERROR', `Unsupported content type: ${expectedContentType}`);
}
