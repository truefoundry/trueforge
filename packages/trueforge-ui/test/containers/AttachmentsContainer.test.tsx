// @vitest-environment jsdom
import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type AttachmentAdapter,
  type PendingAttachment,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState, type ReactNode } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { AttachmentPickerButtonProps } from '@/atoms/AttachmentPickerButton.js';
import type { AttachmentPreviewDialogProps } from '@/atoms/AttachmentPreviewDialog.js';
import {
  ComposerAttachmentPickerContainer,
  ComposerAttachmentsContainer,
  MessageAttachmentsContainer,
} from '@/containers/AttachmentsContainer.js';
import { FilePreviewProvider, useFilePreview } from '@/filePreview/FilePreviewContext.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer } from '../server/mockServer.js';
import { RuntimeHarness } from './RuntimeHarness.js';

beforeAll(() => {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:composer-preview'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  });
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

function createAttachmentAdapter(remove: AttachmentAdapter['remove']): AttachmentAdapter {
  return {
    accept: 'image/*,.pdf',
    add: async ({ file }) => ({
      id: `pending-${file.name}`,
      type: file.type.startsWith('image/') ? 'image' : 'file',
      name: file.name,
      contentType: file.type,
      file,
      status: { type: 'requires-action', reason: 'composer-send' },
    }),
    remove,
    send: async (attachment: PendingAttachment) => ({
      ...attachment,
      status: { type: 'complete' },
      content: [
        {
          type: 'file',
          data: 'data:application/octet-stream;base64,AA==',
          mimeType: attachment.contentType ?? 'application/octet-stream',
          filename: attachment.name,
        },
      ],
    }),
  };
}

function AttachmentRuntimeHarness({ adapter, children }: { adapter: AttachmentAdapter; children: ReactNode }) {
  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages: [],
    convertMessage: message => message,
    onNew: async () => {},
    adapters: { attachments: adapter },
  });

  return <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>;
}

function PickerOverride(props: AttachmentPickerButtonProps) {
  return (
    <button type="button" {...props}>
      Choose attachment
    </button>
  );
}

function PreviewOverride({ previewSrc, children }: AttachmentPreviewDialogProps) {
  return (
    <div data-testid="attachment-preview-slot" data-preview-src={previewSrc}>
      {children}
    </div>
  );
}

/** Stands in for FilePreviewHost: reads the opened target's bytes the way the panel loader does. */
function PreviewProbe() {
  const { target } = useFilePreview();
  const [text, setText] = useState<string | undefined>(undefined);

  useEffect(() => {
    setText(undefined);
    void target?.load().then(blob => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') setText(reader.result);
      };
      reader.readAsText(blob);
    });
  }, [target]);

  if (target == null) return null;
  return (
    <>
      <span data-testid="preview-name">{target.name}</span>
      {text != null ? <span data-testid="preview-text">{text}</span> : null}
    </>
  );
}

describe('attachment containers', () => {
  it('uses the picker slot, stages a selected file, supplies its preview, and removes it', async () => {
    const remove = vi.fn<AttachmentAdapter['remove']>(async () => {});
    const adapter = createAttachmentAdapter(remove);

    render(
      <SlotsProvider
        overrides={{
          AttachmentPickerButton: PickerOverride,
          AttachmentPreviewDialog: PreviewOverride,
        }}
      >
        <AttachmentRuntimeHarness adapter={adapter}>
          <ComposerAttachmentPickerContainer />
          <ComposerAttachmentsContainer />
        </AttachmentRuntimeHarness>
      </SlotsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Choose attachment' }));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    if (input === null) {
      throw new Error('Expected attachment file input');
    }
    expect(input).toHaveAttribute('accept', 'image/*,.pdf');

    const file = new File(['image'], 'diagram.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByTestId('attachment-preview-slot')).toHaveAttribute(
        'data-preview-src',
        'blob:composer-preview',
      );
    });
    expect(screen.getByRole('img', { name: 'diagram.png' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove file' }));

    await waitFor(() => {
      expect(screen.queryByRole('img', { name: 'diagram.png' })).not.toBeInTheDocument();
    });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove.mock.calls[0]?.[0]).toMatchObject({
      id: 'pending-diagram.png',
      name: 'diagram.png',
      contentType: 'image/png',
    });
  });

  it('shows the staged file name and size', async () => {
    const adapter = createAttachmentAdapter(async () => {});

    render(
      <AttachmentRuntimeHarness adapter={adapter}>
        <ComposerAttachmentPickerContainer />
        <ComposerAttachmentsContainer />
      </AttachmentRuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Attachment' }));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) {
      throw new Error('Expected attachment file input');
    }

    const file = new File([new Uint8Array(2048)], 'report.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText('report.pdf')).toBeInTheDocument();
    expect(screen.getByText('2.00 KB')).toBeInTheDocument();
    expect(document.querySelector('.aui-composer-attachments')).toHaveClass(
      'flex-nowrap',
      'overflow-x-auto',
      'overflow-y-hidden',
      'aui-scrollbar-hidden',
    );
  });

  it('labels a staged pasted-text attachment with the start of its content', async () => {
    const adapter: AttachmentAdapter = { ...createAttachmentAdapter(async () => {}), accept: '*' };

    render(
      <AttachmentRuntimeHarness adapter={adapter}>
        <ComposerAttachmentPickerContainer />
        <ComposerAttachmentsContainer />
      </AttachmentRuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Attachment' }));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) {
      throw new Error('Expected attachment file input');
    }

    const file = new File(['abcdefghijklmnopqrstuvwxyz'], 'pasted-text-1.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText('abcdefghij…')).toBeInTheDocument();
    expect(screen.getByText('Pasted')).toBeInTheDocument();
    expect(screen.queryByText('pasted-text-1.txt')).not.toBeInTheDocument();
  });

  it('labels a sent pasted-text attachment from its data URI', () => {
    const data = `data:text/plain;base64,${Buffer.from('  \n abcdefghijklmnopqrstuvwxyz').toString('base64')}`;

    render(
      <RuntimeHarness
        messages={[
          {
            role: 'user',
            content: 'see attached',
            attachments: [
              {
                id: 'paste-1',
                type: 'file',
                name: 'pasted-text-1.txt',
                contentType: 'text/plain',
                status: { type: 'complete' },
                content: [{ type: 'file', mimeType: 'text/plain', filename: 'pasted-text-1.txt', data }],
              },
            ],
          },
        ]}
      >
        <ThreadPrimitive.Messages>{() => <MessageAttachmentsContainer />}</ThreadPrimitive.Messages>
      </RuntimeHarness>,
    );

    expect(screen.getByText('abcdefghij…')).toBeInTheDocument();
    expect(screen.queryByText('pasted-text-1.txt')).not.toBeInTheDocument();
  });

  it('opens a staged pasted-text attachment in the file preview panel', async () => {
    const adapter: AttachmentAdapter = { ...createAttachmentAdapter(async () => {}), accept: '*' };

    render(
      <AttachmentRuntimeHarness adapter={adapter}>
        <FilePreviewProvider>
          <ComposerAttachmentPickerContainer />
          <ComposerAttachmentsContainer />
          <PreviewProbe />
        </FilePreviewProvider>
      </AttachmentRuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Attachment' }));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) {
      throw new Error('Expected attachment file input');
    }
    fireEvent.change(input, {
      target: { files: [new File(['pasted body'], 'pasted-text-1.txt', { type: 'text/plain' })] },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Preview pasted-text-1.txt' }));

    expect(await screen.findByTestId('preview-text')).toHaveTextContent('pasted body');
    expect(screen.getByTestId('preview-name')).toHaveTextContent('Pasted text');
  });

  it('opens a sent pasted-text attachment from its data URI', async () => {
    const data = `data:text/plain;base64,${Buffer.from('sent pasted body').toString('base64')}`;

    render(
      <RuntimeHarness
        messages={[
          {
            role: 'user',
            content: 'see attached',
            attachments: [
              {
                id: 'paste-1',
                type: 'file',
                name: 'pasted-text-1.txt',
                contentType: 'text/plain',
                status: { type: 'complete' },
                content: [{ type: 'file', mimeType: 'text/plain', filename: 'pasted-text-1.txt', data }],
              },
            ],
          },
        ]}
      >
        <FilePreviewProvider>
          <ThreadPrimitive.Messages>{() => <MessageAttachmentsContainer />}</ThreadPrimitive.Messages>
          <PreviewProbe />
        </FilePreviewProvider>
      </RuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Preview pasted-text-1.txt' }));

    expect(await screen.findByTestId('preview-text')).toHaveTextContent('sent pasted body');
  });

  it('keeps regular file chips non-interactive', async () => {
    const adapter = createAttachmentAdapter(async () => {});

    render(
      <AttachmentRuntimeHarness adapter={adapter}>
        <FilePreviewProvider>
          <ComposerAttachmentPickerContainer />
          <ComposerAttachmentsContainer />
        </FilePreviewProvider>
      </AttachmentRuntimeHarness>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add Attachment' }));
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) {
      throw new Error('Expected attachment file input');
    }
    fireEvent.change(input, { target: { files: [new File(['x'], 'report.pdf', { type: 'application/pdf' })] } });

    expect(await screen.findByText('report.pdf')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Preview report.pdf' })).not.toBeInTheDocument();
  });

  it('opens a full-size preview for a sent image attachment', () => {
    render(
      <RuntimeHarness
        messages={[
          {
            role: 'user',
            content: 'Please inspect this',
            attachments: [
              {
                id: 'image-1',
                type: 'image',
                name: 'result.png',
                contentType: 'image/png',
                status: { type: 'complete' },
                content: [
                  {
                    type: 'image',
                    image: 'data:image/png;base64,iVBORw0KGgo=',
                    filename: 'result.png',
                  },
                ],
              },
            ],
          },
        ]}
      >
        <ThreadPrimitive.Messages>{() => <MessageAttachmentsContainer />}</ThreadPrimitive.Messages>
      </RuntimeHarness>,
    );

    expect(screen.queryByRole('button', { name: 'Remove file' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open attachment preview' }));

    const dialog = screen.getByRole('dialog', { name: 'Attachment preview' });
    expect(dialog).toHaveAttribute('open');
    expect(screen.getByRole('img', { name: 'Attachment preview' })).toHaveAttribute(
      'src',
      'data:image/png;base64,iVBORw0KGgo=',
    );
  });

  it('requests stored image URLs across messages in one call and keeps the chip when a load fails', async () => {
    class FakeImage {
      onload?: () => void;
      set src(url: string) {
        if (!url.includes('missing')) queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    const getAttachmentUrls = vi.fn(async ({ attachmentIds }: { attachmentIds: string[] }) =>
      Object.fromEntries(attachmentIds.map(id => [id, `https://s3.test/${id}`])),
    );
    const stored = (attachmentId: string, type: 'image' | 'file') => ({
      id: attachmentId,
      type,
      name: attachmentId,
      contentType: type === 'image' ? 'image/png' : 'application/pdf',
      status: { type: 'complete' as const },
      content: [],
      attachmentId,
      attachmentSessionId: 's1',
    });

    render(
      <ServerProvider server={createMockAgentUIServer({ getAttachmentUrls })}>
        <RuntimeHarness
          messages={[
            { role: 'user', content: 'one', attachments: [stored('a.png', 'image'), stored('report.pdf', 'file')] },
            { role: 'user', content: 'two', attachments: [stored('b.png', 'image'), stored('missing.png', 'image')] },
          ]}
        >
          <ThreadPrimitive.Messages>{() => <MessageAttachmentsContainer />}</ThreadPrimitive.Messages>
        </RuntimeHarness>
      </ServerProvider>,
    );

    expect(await screen.findByRole('img', { name: 'a.png' })).toHaveAttribute('src', 'https://s3.test/a.png');
    expect(await screen.findByRole('img', { name: 'b.png' })).toHaveAttribute('src', 'https://s3.test/b.png');
    expect(screen.getByText('missing.png')).toBeInTheDocument();
    expect(getAttachmentUrls.mock.calls).toEqual([
      [{ sessionId: 's1', attachmentIds: ['a.png', 'b.png', 'missing.png'] }],
    ]);
    vi.unstubAllGlobals();
  });

  it('renders artifact attachments as named chips without a byte size', () => {
    render(
      <RuntimeHarness
        messages={[
          {
            role: 'user',
            content: 'Use this artifact',
            attachments: [
              {
                id: 'artifact-1',
                type: 'artifact-file:report.pdf',
                name: 'Q3 report',
                contentType: 'application/vnd.trueforge.artifact',
                status: { type: 'complete' },
                content: [
                  {
                    type: 'file',
                    mimeType: 'application/vnd.trueforge.artifact',
                    filename: 'Q3 report',
                    data: 'art-1',
                  },
                ],
              },
              {
                id: 'artifact-2',
                type: 'artifact-folder',
                name: 'To-Do App',
                contentType: 'application/vnd.trueforge.artifact',
                status: { type: 'complete' },
                content: [
                  {
                    type: 'file',
                    mimeType: 'application/vnd.trueforge.artifact',
                    filename: 'To-Do App',
                    data: 'art-2',
                  },
                ],
              },
            ],
          },
        ]}
      >
        <ThreadPrimitive.Messages>{() => <MessageAttachmentsContainer />}</ThreadPrimitive.Messages>
      </RuntimeHarness>,
    );

    expect(screen.getByText('Q3 report')).toBeInTheDocument();
    expect(screen.getByText('To-Do App')).toBeInTheDocument();
    expect(screen.queryByText(/KB/)).not.toBeInTheDocument();
    expect(document.querySelector('.lucide-gallery-horizontal-end')).toBeNull();
    expect(document.querySelector('.lucide-file-text')).not.toBeNull();
    expect(document.querySelector('.lucide-folder')).not.toBeNull();
  });
});
