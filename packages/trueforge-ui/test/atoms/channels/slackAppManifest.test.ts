import { describe, expect, it } from 'vitest';

import { slackAppManifest } from '@/atoms/channels/slackAppManifest.js';

describe('slackAppManifest', () => {
  it('truncates display_information.name to Slack’s 35-character limit', () => {
    const longName = 'a'.repeat(50);
    const yaml = slackAppManifest({ agentName: longName });
    expect(yaml).toContain(`  name: "${'a'.repeat(35)}"`);
    expect(yaml).toContain(`    display_name: "${longName}"`);
  });

  it('quotes YAML literal agent names as strings', () => {
    const yaml = slackAppManifest({ agentName: 'true' });
    expect(yaml).toContain('  name: "true"');
    expect(yaml).toContain('    display_name: "true"');
  });

  it('falls back to TrueForge when agentName is omitted or blank', () => {
    expect(slackAppManifest({})).toContain('  name: "TrueForge"');
    expect(slackAppManifest({ agentName: '   ' })).toContain('  name: "TrueForge"');
  });
});
