// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { PushArtifactStatus } from '@/atoms/artifacts/PushArtifactResult.js';
import {
  PushArtifactSandboxCoverageProvider,
  usePushArtifactSandboxCoverage,
} from '@/containers/PushArtifactSandboxCoverage.js';

function HideProbe() {
  const hide = usePushArtifactSandboxCoverage()?.hideSandboxArtifacts ?? false;
  return <output aria-label="hide">{hide ? 'yes' : 'no'}</output>;
}

function Chip({ toolCallId, status }: { toolCallId: string; status: PushArtifactStatus }) {
  const report = usePushArtifactSandboxCoverage()?.report;
  useEffect(() => {
    report?.(toolCallId, status);
  }, [report, toolCallId, status]);
  useEffect(() => {
    return () => {
      report?.(toolCallId, null);
    };
  }, [report, toolCallId]);
  return <div data-testid={`chip-${toolCallId}`} />;
}

function Harness({ hasSavedPushes, children }: { hasSavedPushes: boolean; children?: ReactNode }) {
  return (
    <PushArtifactSandboxCoverageProvider hasSavedPushes={hasSavedPushes}>
      <HideProbe />
      {children}
    </PushArtifactSandboxCoverageProvider>
  );
}

describe('PushArtifactSandboxCoverageProvider', () => {
  it('hides sandbox while a mounted chip is ready', () => {
    render(
      <Harness hasSavedPushes>
        <Chip toolCallId="push-1" status={PushArtifactStatus.Ready} />
      </Harness>,
    );
    expect(screen.getByLabelText('hide')).toHaveTextContent('yes');
  });

  it('shows sandbox when every mounted chip is unavailable', () => {
    render(
      <Harness hasSavedPushes>
        <Chip toolCallId="push-1" status={PushArtifactStatus.Unavailable} />
      </Harness>,
    );
    expect(screen.getByLabelText('hide')).toHaveTextContent('no');
  });

  it('forgets an unmounted chip so a leftover ready status cannot keep sandbox hidden', () => {
    const { rerender } = render(
      <Harness hasSavedPushes>
        <Chip toolCallId="push-old" status={PushArtifactStatus.Ready} />
        <Chip toolCallId="push-new" status={PushArtifactStatus.Unavailable} />
      </Harness>,
    );
    expect(screen.getByLabelText('hide')).toHaveTextContent('yes');

    act(() => {
      rerender(
        <Harness hasSavedPushes>
          <Chip toolCallId="push-new" status={PushArtifactStatus.Unavailable} />
        </Harness>,
      );
    });

    expect(screen.queryByTestId('chip-push-old')).not.toBeInTheDocument();
    expect(screen.getByLabelText('hide')).toHaveTextContent('no');
  });
});
