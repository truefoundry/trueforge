export function isSafeObjectKeySegment(value: string): boolean {
  return value !== '' && value !== '.' && value !== '..' && !value.includes('/') && !value.includes('\\');
}

export function sessionAttachmentsPrefix({ tenant_id, session_id }: { tenant_id: string; session_id: string }): string {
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
  return `${sessionAttachmentsPrefix({ tenant_id, session_id })}${attachment_id}`;
}
