import { AgentSandboxRequiredError, InvalidAgentSendInputError, InvalidFileInputError } from '../../../src/core/errors';
import { EventType, type UserMessage } from '../../../src/core/events/schema';
import {
  buildAttachedArtifactsAnnouncement,
  buildUploadedFilesAnnouncement,
  extractAttachedArtifactNamesInAnnouncement,
  extractUploadedFilesInAnnouncement,
  isEmptyMessageContent,
  processAgentUserInput,
  type FileContentPart,
} from '../../../src/core/runtime/UserInputMessage';
import '../harnessMocks';
import { makeStubPublicSandbox } from '../harnessMocks';

describe('UserInputMessage validation', () => {
  const sandbox = makeStubPublicSandbox();

  it('detects empty string content', () => {
    expect(isEmptyMessageContent('   ')).toBe(true);
    expect(isEmptyMessageContent('hello')).toBe(false);
  });

  it('detects empty multipart content', () => {
    expect(isEmptyMessageContent([])).toBe(true);
    expect(isEmptyMessageContent([{ type: 'text', text: 'hi' }])).toBe(false);
  });

  it('rejects file uploads when sandbox is unavailable', async () => {
    const msg: UserMessage = {
      type: EventType.USER_MESSAGE,
      content: [
        {
          type: 'file',
          name: 'notes.txt',
          data: 'data:text/plain;base64,bm90ZXM=',
        } satisfies FileContentPart,
      ],
    };

    await expect(processAgentUserInput(msg, undefined, false)).rejects.toBeInstanceOf(AgentSandboxRequiredError);
    await expect(processAgentUserInput(msg, undefined, false)).rejects.toMatchObject({
      message: 'File uploads requiring sandbox are not supported: no sandbox configured for this agent',
    });
  });

  it('rejects attached artifacts when artifact tools are not mounted', async () => {
    const msg: UserMessage = {
      type: EventType.USER_MESSAGE,
      content: [{ type: 'artifact', name: 'Report', artifact_id: 'art-1' }],
    };

    await expect(processAgentUserInput(msg, sandbox, false)).rejects.toBeInstanceOf(InvalidAgentSendInputError);
    await expect(processAgentUserInput(msg, sandbox, false)).rejects.toMatchObject({
      message: 'Attached artifacts are not supported: artifact tools are not available for this agent',
    });
  });

  it('accepts text-only messages when artifact tools are not mounted', async () => {
    const msg: UserMessage = { type: EventType.USER_MESSAGE, content: [{ type: 'text', text: 'hello' }] };

    const { message } = await processAgentUserInput(msg, undefined, false);

    expect(message.content).toEqual([{ type: 'text', text: 'hello' }]);
  });

  it('keeps stored images and PDFs byte-free until the model call', async () => {
    const msg: UserMessage = {
      type: EventType.USER_MESSAGE,
      content: [
        {
          type: 'attachment',
          attachment_id: 'image-1',
          name: 'chart.png',
          mime_type: 'image/png',
          size_bytes: 12,
        },
        {
          type: 'attachment',
          attachment_id: 'pdf-1',
          name: 'report.pdf',
          mime_type: 'application/pdf',
          size_bytes: 34,
        },
      ],
    };

    const result = await processAgentUserInput(msg, undefined, false);

    expect(result.message.content).toEqual([
      {
        type: 'attachment_ref',
        attachment_id: 'image-1',
        name: 'chart.png',
        mime_type: 'image/png',
        size_bytes: 12,
      },
      {
        type: 'attachment_ref',
        attachment_id: 'pdf-1',
        name: 'report.pdf',
        mime_type: 'application/pdf',
        size_bytes: 34,
      },
    ]);
    expect(result.attachmentErrors).toEqual([]);
  });

  it('announces attached artifact names and ids before the text', async () => {
    const msg: UserMessage = {
      type: EventType.USER_MESSAGE,
      content: [
        { type: 'text', text: 'Update these' },
        { type: 'artifact', name: 'Report', artifact_id: 'art-1' },
        { type: 'artifact', name: 'Dashboard', artifact_id: 'art-2' },
      ],
    };

    const { message } = await processAgentUserInput(msg, sandbox, true);

    expect(message.content).toEqual([
      {
        type: 'text',
        text: expect.stringContaining(
          'Attached artifacts (2):\n[artifact_1]\n  name: Report\n  artifact_id: art-1\n\n[artifact_2]\n  name: Dashboard\n  artifact_id: art-2',
        ),
      },
      { type: 'text', text: 'Update these' },
    ]);
  });

  it('rejects empty file names', async () => {
    const msg: UserMessage = {
      type: EventType.USER_MESSAGE,
      content: [
        {
          type: 'file',
          name: '',
          data: 'data:text/plain;base64,bm90ZXM=',
        } satisfies FileContentPart,
      ],
    };

    await expect(processAgentUserInput(msg, sandbox, false)).rejects.toBeInstanceOf(InvalidFileInputError);
    await expect(processAgentUserInput(msg, sandbox, false)).rejects.toMatchObject({
      message: 'File name must not be empty',
    });
  });

  it('rejects path traversal in file names', async () => {
    const msg: UserMessage = {
      type: EventType.USER_MESSAGE,
      content: [
        {
          type: 'file',
          name: '../secrets.txt',
          data: 'data:text/plain;base64,c2VjcmV0',
        } satisfies FileContentPart,
      ],
    };

    await expect(processAgentUserInput(msg, sandbox, false)).rejects.toBeInstanceOf(InvalidFileInputError);
    await expect(processAgentUserInput(msg, sandbox, false)).rejects.toMatchObject({
      message: 'File name contains path traversal: ../secrets.txt',
    });
  });

  it('rejects malformed file data URIs', async () => {
    const msg: UserMessage = {
      type: EventType.USER_MESSAGE,
      content: [
        {
          type: 'file',
          name: 'broken.txt',
          data: 'not-a-data-uri',
        } satisfies FileContentPart,
      ],
    };

    await expect(processAgentUserInput(msg, sandbox, false)).rejects.toBeInstanceOf(InvalidFileInputError);
    await expect(processAgentUserInput(msg, sandbox, false)).rejects.toMatchObject({
      message: 'File data URI is missing or has unparseable MIME type',
    });
  });

  it('reads filename and content type back from an uploaded-files announcement', () => {
    const text = buildUploadedFilesAnnouncement([
      { filename: 'my report.csv', path: '/sandbox/my report.csv', mime: 'text/csv', size: 4 },
      { filename: 'notes.txt', path: '/sandbox/notes.txt', mime: 'text/plain', size: 2 },
    ]);
    expect(extractUploadedFilesInAnnouncement(text)).toEqual([
      { filename: 'my report.csv', mime: 'text/csv' },
      { filename: 'notes.txt', mime: 'text/plain' },
    ]);
  });

  it('reads artifact names back from an attached-artifacts announcement', () => {
    const text = buildAttachedArtifactsAnnouncement([
      { type: 'artifact', name: 'Q3 report', artifact_id: 'art-1' },
      { type: 'artifact', name: 'Dashboard', artifact_id: 'art-2' },
    ]);
    expect(extractAttachedArtifactNamesInAnnouncement(text)).toEqual(['Q3 report', 'Dashboard']);
    expect(extractAttachedArtifactNamesInAnnouncement('<tfy-internal>remember this</tfy-internal>')).toEqual([]);
  });

  it('reads at most 10 artifact names from text mimicking an announcement', () => {
    const text = Array.from({ length: 50 }, (_, i) => `name: fake ${String(i)}\nartifact_id: id-${String(i)}`).join(
      '\n',
    );
    expect(extractAttachedArtifactNamesInAnnouncement(text)).toHaveLength(10);
  });

  it('returns nothing for text that is not an uploaded-files announcement', () => {
    expect(extractUploadedFilesInAnnouncement('filename: only\nhello')).toEqual([]);
    expect(extractUploadedFilesInAnnouncement('<tfy-internal>remember this</tfy-internal>')).toEqual([]);
  });
});
