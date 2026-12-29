'use client';

import { ComposerPrimitive, MessagePrimitive, useAui, useAuiState } from '@assistant-ui/react';
import { isArtifactAttachment } from '@truefoundry/trueforge-assistant-ui-runtime';

import { useArtifactAttachmentIcon } from '../atoms/artifacts/useArtifactAttachmentIcon.js';
import { USER_MESSAGE_ATTACHMENT_PREVIEW_REM } from '../constants/attachments.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { isImageAttachment, useAttachmentPreviewSrc } from './useAttachmentPreviewSrc.js';
import { usePastedTextLabel } from './usePastedTextLabel.js';
import { usePastedTextPreview } from './usePastedTextPreview.js';

function base64DataUriByteSize(data: string): number | undefined {
  const commaIndex = data.indexOf(',');
  if (commaIndex < 0 || !data.slice(0, commaIndex).endsWith(';base64')) return undefined;

  const payload = data.slice(commaIndex + 1).replace(/\s/g, '');
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

function useAttachmentSizeBytes(): number | undefined {
  const isArtifact = useAuiState(s => isArtifactAttachment(s.attachment));
  const storedSize = useAuiState(s =>
    'sizeBytes' in s.attachment && typeof s.attachment.sizeBytes === 'number' ? s.attachment.sizeBytes : undefined,
  );
  const fileSize = useAuiState(s => ('file' in s.attachment ? s.attachment.file?.size : undefined));
  const data = useAuiState(s => {
    const filePart = s.attachment.content?.find(part => part.type === 'file');
    return filePart?.type === 'file' ? filePart.data : undefined;
  });
  // Artifact ids are not file payloads; skip the data-URI byte-size estimate.
  if (isArtifact) return undefined;
  return storedSize ?? fileSize ?? (data == null ? undefined : base64DataUriByteSize(data));
}

function ComposerAttachmentItem() {
  const AttachmentPreviewDialog = useSlot('AttachmentPreviewDialog');
  const AttachmentCard = useSlot('AttachmentCard');
  const aui = useAui();
  const attachment = useAuiState(s => s.attachment);
  const name = attachment.name;
  const contentType = attachment.contentType;
  const type = attachment.type;
  const isArtifact = isArtifactAttachment(attachment);
  const artifactIconName = useArtifactAttachmentIcon(attachment);
  const isImage = !isArtifact && isImageAttachment(type, contentType);
  const previewSrc = useAttachmentPreviewSrc();
  const sizeBytes = useAttachmentSizeBytes();
  const { label, loading: labelLoading } = usePastedTextLabel();
  const onOpen = usePastedTextPreview();

  return (
    <AttachmentPreviewDialog previewSrc={previewSrc}>
      <AttachmentCard
        name={name}
        label={label}
        labelLoading={labelLoading}
        contentType={contentType}
        sizeBytes={sizeBytes}
        previewSrc={previewSrc}
        isImage={isImage}
        iconName={isArtifact ? artifactIconName : undefined}
        size="chip"
        {...(onOpen && { onOpen })}
        onRemove={() => void aui.attachment().remove()}
      />
    </AttachmentPreviewDialog>
  );
}

function MessageAttachmentItem({ kind }: { kind: 'image' | 'file' }) {
  const AttachmentPreviewDialog = useSlot('AttachmentPreviewDialog');
  const AttachmentCard = useSlot('AttachmentCard');
  const attachment = useAuiState(s => s.attachment);
  const name = attachment.name;
  const contentType = attachment.contentType;
  const type = attachment.type;
  const isArtifact = isArtifactAttachment(attachment);
  const artifactIconName = useArtifactAttachmentIcon(attachment);
  const isImage = !isArtifact && isImageAttachment(type, contentType);
  const previewSrc = useAttachmentPreviewSrc();
  const sizeBytes = useAttachmentSizeBytes();
  const { label, loading: labelLoading } = usePastedTextLabel();
  const onOpen = usePastedTextPreview();
  const isPreview = isImage && previewSrc != null;

  if ((kind === 'image') !== isPreview) return null;

  const card = (
    <AttachmentCard
      name={name}
      label={label}
      labelLoading={labelLoading}
      contentType={contentType}
      sizeBytes={sizeBytes}
      previewSrc={previewSrc}
      isImage={isImage}
      iconName={isArtifact ? artifactIconName : undefined}
      size={isImage ? 'preview' : 'chip'}
      previewRem={USER_MESSAGE_ATTACHMENT_PREVIEW_REM}
      {...(onOpen && { onOpen })}
    />
  );

  if (isPreview && previewSrc) {
    return <AttachmentPreviewDialog previewSrc={previewSrc}>{card}</AttachmentPreviewDialog>;
  }

  return card;
}

export function ComposerAttachmentsContainer() {
  return (
    <div className="aui-composer-attachments aui-scrollbar-hidden flex w-full min-w-0 flex-row flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden empty:hidden">
      <ComposerPrimitive.Attachments>{() => <ComposerAttachmentItem />}</ComposerPrimitive.Attachments>
    </div>
  );
}

const messageAttachmentRowClass = 'flex flex-row flex-wrap justify-end gap-2 empty:hidden';

export function MessageAttachmentsContainer() {
  return (
    <div className="aui-user-message-attachments-end col-span-full col-start-1 row-start-1 flex w-full flex-col items-end gap-2">
      <div className={messageAttachmentRowClass}>
        <MessagePrimitive.Attachments>{() => <MessageAttachmentItem kind="image" />}</MessagePrimitive.Attachments>
      </div>
      <div className={messageAttachmentRowClass}>
        <MessagePrimitive.Attachments>{() => <MessageAttachmentItem kind="file" />}</MessagePrimitive.Attachments>
      </div>
    </div>
  );
}

export function ComposerAttachmentPickerContainer() {
  const AttachmentPickerButton = useSlot('AttachmentPickerButton');
  return (
    <ComposerPrimitive.AddAttachment asChild>
      <AttachmentPickerButton />
    </ComposerPrimitive.AddAttachment>
  );
}
