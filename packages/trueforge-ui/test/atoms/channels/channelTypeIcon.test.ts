import { describe, expect, it } from 'vitest';

import { channelTypeIcon } from '@/atoms/channels/channelTypeIcon.js';

describe('channelTypeIcon', () => {
  it('returns the Slack icon for Slack channels', () => {
    expect(channelTypeIcon('slack')).toBe('slack');
  });

  it('returns the radio icon when the channel type is unmapped', () => {
    expect(channelTypeIcon('teams')).toBe('radio');
  });
});
