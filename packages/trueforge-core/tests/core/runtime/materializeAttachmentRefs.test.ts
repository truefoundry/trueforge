import { AttachmentContentCache } from '../../../src/core/attachments/AttachmentContentCache';
import { materializeAttachmentRefs } from '../../../src/core/runtime/materializeAttachmentRefs';

describe('materializeAttachmentRefs', () => {
  it('loads image and PDF bytes immediately before a model request', async () => {
    const getObject = jest.fn(({ attachment_id }: { attachment_id: string; max_bytes: number }) => {
      const body = attachment_id === 'image-1' ? new Uint8Array([1, 2]) : new Uint8Array([3, 4, 5]);
      return Promise.resolve({
        body,
        size_bytes: body.byteLength,
        content_type: attachment_id === 'image-1' ? 'image/png' : 'application/pdf',
        metadata: {},
      });
    });
    const cache = new AttachmentContentCache({ resolver: { getObject }, max_bytes: 10 });
    const onUnavailable = jest.fn();

    const messages = await materializeAttachmentRefs({
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'attachment_ref',
              attachment_id: 'image-1',
              name: 'chart.png',
              mime_type: 'image/png',
              size_bytes: 2,
            },
            {
              type: 'attachment_ref',
              attachment_id: 'pdf-1',
              name: 'report.pdf',
              mime_type: 'application/pdf',
              size_bytes: 3,
            },
          ],
        },
      ],
      cache,
      onUnavailable,
    });

    expect(messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AQI=' } },
          {
            type: 'file',
            file: { filename: 'report.pdf', file_data: 'data:application/pdf;base64,AwQF' },
          },
        ],
      },
    ]);
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  it('replaces unavailable content with a stable placeholder', async () => {
    const cache = new AttachmentContentCache({
      resolver: { getObject: () => Promise.resolve(undefined) },
      max_bytes: 10,
    });
    const onUnavailable = jest.fn();

    const messages = await materializeAttachmentRefs({
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'attachment_ref',
              attachment_id: 'missing',
              name: 'missing.png',
              mime_type: 'image/png',
              size_bytes: 2,
            },
          ],
        },
      ],
      cache,
      onUnavailable,
    });

    expect(messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '[Attachment unavailable: missing.png]' }] },
    ]);
    expect(onUnavailable).toHaveBeenCalledWith({
      attachment_id: 'missing',
      error: expect.objectContaining({ message: 'Attachment object was not found' }),
    });
  });
});
