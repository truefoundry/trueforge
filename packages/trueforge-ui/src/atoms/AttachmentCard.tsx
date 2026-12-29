'use client';

import { isPastedTextAttachmentName } from '@/utils/attachments.js';
import { USER_MESSAGE_ATTACHMENT_PREVIEW_REM } from '../constants/attachments.js';
import { Icon } from '../icons/Icon.js';
import { formatFileSize } from '../utils/formatFileSize.js';
import { auiButtonClass } from './lib/buttonClasses.js';
import { cn } from './lib/cn.js';
import { Avatar, AvatarFallback, AvatarImage } from './primitives/Avatar.js';
import { Skeleton } from './primitives/Skeleton.js';
import { Tooltip } from './primitives/Tooltip.js';

export { USER_MESSAGE_ATTACHMENT_PREVIEW_REM };

export type AttachmentCardSize = 'chip' | 'preview';

export type AttachmentCardProps = {
  name: string;
  /** Shown in place of `name` (e.g. a content snippet for pasted text); `name` stays the tooltip. */
  label?: string;
  /** Shows a placeholder while `label` is being loaded. */
  labelLoading?: boolean;
  contentType?: string;
  sizeBytes?: number;
  previewSrc?: string;
  isImage?: boolean;
  /** Overrides the file-extension icon (e.g. artifact chips). */
  iconName?: string;
  size?: AttachmentCardSize;
  /** When set, constrains image preview and file chip width to this rem size. */
  previewRem?: number;
  onRemove?: () => void;
  /** Makes a file chip a button that opens the attachment's content in the preview panel. */
  onOpen?: () => void;
  className?: string;
};

const FILE_ICON_BY_EXTENSION: Record<string, string> = {
  pdf: 'file-text',
  ppt: 'file-text',
  pptx: 'file-text',
  doc: 'file-text',
  docx: 'file-text',
  txt: 'file-text',
  csv: 'file-spreadsheet',
  xls: 'file-spreadsheet',
  xlsx: 'file-spreadsheet',
  json: 'file-code',
};

export function getAttachmentFileIconName(name: string): string {
  if (isPastedTextAttachmentName(name)) return 'square-text';
  const dotIndex = name.lastIndexOf('.');
  const extension = dotIndex > 0 && dotIndex < name.length - 1 ? name.slice(dotIndex + 1).toLowerCase() : undefined;
  return extension == null ? 'file' : (FILE_ICON_BY_EXTENSION[extension] ?? 'file');
}

export function AttachmentCard({
  name,
  label,
  labelLoading = false,
  sizeBytes,
  previewSrc,
  isImage = false,
  iconName,
  size = 'chip',
  previewRem,
  onRemove,
  onOpen,
  className,
}: AttachmentCardProps) {
  if (size === 'preview' && isImage && previewSrc) {
    const previewSize = previewRem != null ? { width: `${previewRem}rem`, height: `${previewRem}rem` } : undefined;

    return (
      <div
        data-slot="aui_attachment-preview"
        style={previewSize}
        className={cn(
          'aui-attachment-preview relative shrink-0 cursor-pointer overflow-hidden rounded-lg border border-primary-button-bg/20',
          previewRem == null && 'size-24',
          className,
        )}
      >
        <img src={previewSrc} alt={name} className="h-full w-full object-cover" />
      </div>
    );
  }

  const imageChip = isImage && previewSrc != null;
  const fileIcon = iconName ?? getAttachmentFileIconName(name);
  const metaLabel = isPastedTextAttachmentName(name)
    ? 'Pasted'
    : sizeBytes == null
      ? undefined
      : formatFileSize(sizeBytes);

  const fileContent = (
    <>
      <Icon name={fileIcon} size="1.5rem" className="text-text-secondary shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <Tooltip content={name} side="top" triggerClassName="min-w-0">
          {labelLoading ? (
            <Skeleton aria-label="Loading pasted text" className="bg-primary-button-bg/20 my-0.5 h-4 w-20" />
          ) : (
            <span className="text-text-primary min-w-0 truncate text-sm font-medium">{label ?? name}</span>
          )}
        </Tooltip>
        {metaLabel != null ? <span className="text-text-secondary truncate text-xs">{metaLabel}</span> : null}
      </div>
    </>
  );

  return (
    <div
      data-slot="aui_attachment-chip"
      style={previewRem != null ? { maxWidth: `${previewRem}rem` } : undefined}
      className={cn(
        'aui-attachment-chip group relative shrink-0 overflow-hidden rounded-lg border border-primary-button-bg/20',
        imageChip
          ? 'size-14'
          : cn(
              'bg-secondary-bg flex h-14 min-w-0 items-center gap-2 px-2 py-1.5',
              previewRem == null && 'max-w-40',
              onRemove != null && 'pe-6',
            ),
        className,
      )}
    >
      {imageChip ? (
        <Avatar className="size-full rounded-none">
          <AvatarImage src={previewSrc} alt={name} className="object-cover" />
          <AvatarFallback className="rounded-none bg-secondary-bg bg-none text-text-secondary">
            <Icon name="file" size="1.5rem" className="text-text-secondary" />
          </AvatarFallback>
        </Avatar>
      ) : onOpen != null ? (
        <button
          type="button"
          aria-label={`Preview ${name}`}
          onClick={onOpen}
          className="flex h-full min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left"
        >
          {fileContent}
        </button>
      ) : (
        fileContent
      )}
      {onRemove && (
        <button
          type="button"
          aria-label="Remove file"
          title="Remove file"
          className={auiButtonClass({
            variant: 'ghost',
            size: 'icon',
            className:
              'aui-attachment-tile-remove absolute inset-e-0.5 top-0.5 z-10 size-4 rounded-full bg-black/50 text-white transition-opacity hover:bg-black/70 hover:text-white md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100',
          })}
          onClick={e => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <Icon name="xmark" size="0.625rem" />
        </button>
      )}
    </div>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    AttachmentCard: typeof AttachmentCard;
  }
}
