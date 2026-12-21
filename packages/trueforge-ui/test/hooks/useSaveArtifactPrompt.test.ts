import { describe, expect, it } from 'vitest';

import { saveArtifactPrompt } from '@/hooks/useSaveArtifactPrompt.js';

describe('saveArtifactPrompt', () => {
  it('asks the agent to push a sandbox file to artifacts', () => {
    expect(saveArtifactPrompt({ path: '/opt/tf/outputs/page.html' })).toBe(
      'Push the sandbox file /opt/tf/outputs/page.html to artifacts. Push it as a new artifact only if the file does not exist as an artifact.',
    );
  });
});
