import { SLACK_CHANNEL_TYPE, type ChannelType } from '../../server/types.js';

/** Icon registry name for each known channel type. */
export const CHANNEL_TYPE_ICON = {
  [SLACK_CHANNEL_TYPE]: 'slack',
} as const satisfies Record<ChannelType, string>;

function isMappedChannelType(type: string): type is keyof typeof CHANNEL_TYPE_ICON {
  return Object.hasOwn(CHANNEL_TYPE_ICON, type);
}

/** Registry icon for a connected channel type. Unmapped types use the radio glyph. */
export function channelTypeIcon(type: string): string {
  return isMappedChannelType(type) ? CHANNEL_TYPE_ICON[type] : 'radio';
}
