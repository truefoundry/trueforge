export function isSafeObjectKeySegment(value: string): boolean {
  return value !== '' && value !== '.' && value !== '..' && !value.includes('/') && !value.includes('\\');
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
