const MAX_FILENAME_LENGTH = 100;

export function isSafeObjectKeySegment(value: string): boolean {
  return value !== '' && value !== '.' && value !== '..' && !value.includes('/') && !value.includes('\\');
}

/** Makes an untrusted filename safe for an object key by basically replacing all non-alphanumeric characters with underscores. Keeps the end of long names so the extension survives. */
export function sanitizeFilename(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-MAX_FILENAME_LENGTH);
}

function assertSafeKeySegment({ name, value }: { name: string; value: string }): void {
  if (!isSafeObjectKeySegment(value)) {
    throw new Error(`${name} is not a safe object-key segment`);
  }
}

export function sessionAttachmentsPrefix({ tenant_id, session_id }: { tenant_id: string; session_id: string }): string {
  assertSafeKeySegment({ name: 'tenant_id', value: tenant_id });
  assertSafeKeySegment({ name: 'session_id', value: session_id });
  return `attachments/${tenant_id}/${session_id}/`;
}

export function attachmentObjectKey({
  tenant_id,
  session_id,
  attachment_id,
}: {
  tenant_id: string;
  session_id: string;
  attachment_id: string;
}): string {
  assertSafeKeySegment({ name: 'attachment_id', value: attachment_id });
  return `${sessionAttachmentsPrefix({ tenant_id, session_id })}${attachment_id}`;
}
