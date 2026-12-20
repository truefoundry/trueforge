import { attachmentObjectKey, sessionAttachmentsPrefix } from '../../../src/core/attachments/attachmentPath';

describe('attachmentPath', () => {
  it('builds a session prefix and attachment key', () => {
    expect(sessionAttachmentsPrefix({ tenant_id: 'tenant-1', session_id: 'session-1' })).toBe(
      'attachments/tenant-1/session-1/',
    );
    expect(attachmentObjectKey({ tenant_id: 'tenant-1', session_id: 'session-1', attachment_id: 'attachment-1' })).toBe(
      'attachments/tenant-1/session-1/attachment-1',
    );
  });

  it.each([
    { field: 'tenant_id', value: '' },
    { field: 'tenant_id', value: '..' },
    { field: 'tenant_id', value: 'tenant/other' },
    { field: 'session_id', value: '.' },
    { field: 'session_id', value: 'session\\other' },
    { field: 'attachment_id', value: '..' },
    { field: 'attachment_id', value: 'attachment/other' },
  ])('rejects unsafe $field segments', ({ field, value }) => {
    const input = {
      tenant_id: field === 'tenant_id' ? value : 'tenant-1',
      session_id: field === 'session_id' ? value : 'session-1',
      attachment_id: field === 'attachment_id' ? value : 'attachment-1',
    };
    expect(() => attachmentObjectKey(input)).toThrow(`${field} is not a safe object-key segment`);
  });
});
