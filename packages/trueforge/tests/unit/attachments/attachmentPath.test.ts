import { attachmentObjectKey } from '../../../src/attachments/attachmentPath';

describe('attachmentObjectKey', () => {
  const key = (attachment_id: string) => attachmentObjectKey({ tenant_id: 't1', session_id: 's1', attachment_id });

  it('places the attachment under the session prefix', () => {
    expect(key('a1')).toBe('attachments/t1/s1/a1');
  });

  it.each(['', '.', '..', '../s2/victim', 'a/b', 'a\\b'])('rejects %j', id => {
    expect(() => key(id)).toThrow('Invalid attachment id');
  });
});
