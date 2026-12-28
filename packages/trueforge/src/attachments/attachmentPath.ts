import { isSafeObjectKeySegment } from '@truefoundry/trueforge-core/core';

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
  // Keeps the key inside the session prefix even when a caller skipped request validation.
  if (!isSafeObjectKeySegment(attachment_id)) {
    throw new Error('Invalid attachment id');
  }
  return `${sessionAttachmentsPrefix({ tenant_id, session_id })}${attachment_id}`;
}
