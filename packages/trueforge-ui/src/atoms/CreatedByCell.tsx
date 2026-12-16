'use client';

import type { Subject } from '../server/types.js';
import { createdByLabel } from '../utils/createdBySubject.js';
import { getUserInitials } from './UserAvatar.js';
import { Avatar, AvatarFallback } from './primitives/Avatar.js';
import { Tooltip } from './primitives/Tooltip.js';

export type CreatedByCellProps = {
  subject: Subject | undefined;
};

/** Avatar + truncated label for a Created-by table cell. */
export function CreatedByCell({ subject }: CreatedByCellProps) {
  if (subject == null) {
    return <span className="text-text-secondary text-sm">—</span>;
  }
  const label = createdByLabel(subject);
  const initials = getUserInitials(label) || '?';
  return (
    // Block + max width so truncate has a real bound (max-w-full alone follows content-sized tips).
    <Tooltip content={label} side="bottom" triggerClassName="block min-w-0 w-full max-w-[14rem]">
      <span className="flex min-w-0 w-full items-center gap-2">
        <Avatar size="sm" aria-hidden>
          <AvatarFallback>{initials}</AvatarFallback>
        </Avatar>
        <span className="text-text-secondary truncate text-sm">{label}</span>
      </span>
    </Tooltip>
  );
}
