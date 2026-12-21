'use client';

import { useAuiState } from '@assistant-ui/react';

import { savedPushArtifacts } from '../utils/toolCallParsing.js';
import { PushArtifactResultContainer } from './PushArtifactResultContainer.js';

/**
 * Preview cards for successful `push_artifact` calls, after the message body like sandbox file previews.
 * The tool call itself stays a normal step inside Agent steps.
 */
export function MessagePushArtifactsContainer() {
  const parts = useAuiState(s => s.message.parts);
  const saved = savedPushArtifacts(parts);

  if (saved.length === 0) return null;

  return (
    <div className="flex flex-col" data-testid="aui-message-push-artifacts">
      {saved.map(item => (
        <PushArtifactResultContainer
          key={item.toolCallId}
          toolCallId={item.toolCallId}
          artifactId={item.artifactId}
          name={item.name}
        />
      ))}
    </div>
  );
}
