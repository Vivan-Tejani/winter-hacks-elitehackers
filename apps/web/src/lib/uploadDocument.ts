import { apiFetch, getApiOrigin } from '../api/client.js';

const SAMPLES = {
  RECOVERY_ORDER: 'sample-recovery-order.pdf',
  CLOSURE_NOTICE: 'sample-closure-notice.pdf',
  APPROVAL_ORDER: 'sample-approval-order.pdf',
} as const;

export type DocumentPurpose = keyof typeof SAMPLES;

/** Fetches a bundled made-up document, so anyone can try the app without their own file. */
export async function loadSampleDocument(purpose: DocumentPurpose): Promise<File> {
  const name = SAMPLES[purpose];
  const res = await fetch(`/samples/${name}`);
  if (!res.ok) throw new Error('The sample document could not be loaded.');
  return new File([await res.blob()], name, { type: 'application/pdf' });
}

/** Uploads and validates a document, then returns its file ID. */
export async function uploadDocument(params: {
  file: File;
  purpose: DocumentPurpose;
  token: string;
}): Promise<string> {
  const { file, purpose, token } = params;
  const contentType =
    file.type === 'image/jpeg' || file.type === 'image/png' ? file.type : 'application/pdf';
  const created = await apiFetch<{
    file: { fileId: string };
    upload: { uploadUrl: string; fields: Record<string, string> };
  }>('/v1/files', { method: 'POST', token, body: { purpose, contentType } });

  let res: Response;
  if (created.upload.uploadUrl.startsWith('/')) {
    res = await fetch(`${getApiOrigin()}${created.upload.uploadUrl}`, { method: 'PUT', body: file });
  } else {
    const formData = new FormData();
    for (const [key, value] of Object.entries(created.upload.fields)) {
      formData.append(key, value);
    }
    formData.append('file', file);
    res = await fetch(created.upload.uploadUrl, { method: 'POST', body: formData });
  }
  if (!res.ok) throw new Error(`The upload failed (${res.status}). Try again.`);

  await apiFetch(`/v1/files/${encodeURIComponent(created.file.fileId)}/complete`, {
    method: 'POST',
    token,
  });
  return created.file.fileId;
}
