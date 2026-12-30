// @vitest-environment jsdom
import { AssistantRuntimeProvider, useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { trueForgeExtras } from '@truefoundry/trueforge-assistant-ui-runtime';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { AgentConfigInstructionsProvider } from '@/atoms/draft/AgentConfigInstructionsContext.js';
import { SidebarLayout } from '@/layouts/SidebarLayout.js';
import { ServerProvider } from '@/server/ServerContext.js';
import { ShellModeProvider } from '@/server/ShellModeContext.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';
import { createMockAgentUIServer } from '../server/mockServer.js';

const htmlMessage = {
  role: 'assistant',
  content: ['Done', '', '```sandbox_artifacts', '[Metrics redesign](/tmp/metrics.html)', '```'].join('\n'),
  metadata: { custom: { turnId: 'turn-42', sandboxId: 'sbx-1' } },
} satisfies ThreadMessageLike;

function SidebarPreviewHarness({ children }: { children: ReactNode }) {
  const runtime = useExternalStoreRuntime({
    messages: [htmlMessage],
    isRunning: false,
    convertMessage: (message: ThreadMessageLike) => message,
    onNew: async () => {},
    extras: trueForgeExtras.provide({
      pendingApprovals: [],
      pendingToolResponses: [],
      pendingMcpAuth: null,
      resumeUnavailable: false,
      sandboxId: 'sbx-1',
      respondToToolApproval: async () => {},
      respondToToolResponse: async () => {},
      continueMcpAuth: async () => {},
      downloadSandboxFile: async () => new Blob(['<!doctype html><h1>Metrics</h1>']),
      cancel: async () => {},
      resetFromTurn: async () => {},
      reload: () => {},
      hasOlderHistory: false,
      isLoadingOlderHistory: false,
      loadOlderHistory: async () => {},
      draft: null,
      lastUsedModel: undefined,
    }),
  });

  return (
    <SlotsProvider>
      <ServerProvider server={createMockAgentUIServer()}>
        <ShellModeProvider>
          <AgentConfigInstructionsProvider>
            <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>
          </AgentConfigInstructionsProvider>
        </ShellModeProvider>
      </ServerProvider>
    </SlotsProvider>
  );
}

describe('SidebarLayout file preview', () => {
  it('keeps recent chats visible while the preview fills the chat pane', async () => {
    if (typeof Element.prototype.scrollTo !== 'function') {
      Element.prototype.scrollTo = () => undefined;
    }

    render(
      <SidebarPreviewHarness>
        <SidebarLayout />
      </SidebarPreviewHarness>,
    );

    expect(screen.getByRole('complementary', { name: 'Recent chats' })).toBeInTheDocument();

    fireEvent.click(await screen.findByRole('button', { name: 'Enlarge preview of Metrics redesign' }));
    const panel = await screen.findByRole('complementary', { name: 'Preview of Metrics redesign' });
    expect(screen.getByRole('complementary', { name: 'Recent chats' })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: 'Full page' }));
    await waitFor(() => {
      expect(screen.getByRole('complementary', { name: 'Preview of Metrics redesign' })).toHaveAttribute(
        'data-placement',
        'full',
      );
    });
    expect(screen.getByRole('complementary', { name: 'Recent chats' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Exit full page' }));
    expect(screen.getByRole('complementary', { name: 'Recent chats' })).toBeInTheDocument();
  });
});

describe('SidebarLayout collapse', () => {
  it('collapses to an icon rail and expands from the logo control', () => {
    window.localStorage.removeItem('aui-sidebar-collapsed');

    render(
      <SidebarPreviewHarness>
        <SidebarLayout />
      </SidebarPreviewHarness>,
    );

    const rail = document.querySelector('[data-slot="aui_app-rail"]');
    expect(rail).toHaveAttribute('data-collapsed', 'false');
    expect(document.querySelector('[data-slot="aui_main-pane"]')).not.toBeNull();
    expect(screen.getByRole('complementary', { name: 'Recent chats' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(rail).toHaveAttribute('data-collapsed', 'true');
    expect(screen.queryByRole('complementary', { name: 'Recent chats' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('aui-sidebar-collapsed')).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(rail).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByRole('complementary', { name: 'Recent chats' })).toBeInTheDocument();
    expect(window.localStorage.getItem('aui-sidebar-collapsed')).toBe('0');
  });

  it('opens a chat-history flyout from the collapsed rail without expanding', () => {
    window.localStorage.removeItem('aui-sidebar-collapsed');

    render(
      <SidebarPreviewHarness>
        <SidebarLayout />
      </SidebarPreviewHarness>,
    );

    const rail = document.querySelector('[data-slot="aui_app-rail"]');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(rail).toHaveAttribute('data-collapsed', 'true');
    expect(screen.queryByRole('complementary', { name: 'Recent chats' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open chat history' }));
    expect(rail).toHaveAttribute('data-collapsed', 'true');
    expect(screen.getByRole('dialog', { name: 'Chat History' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Chat History' })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Chat History' })).not.toBeInTheDocument();
  });
});

function createPointerEvent({
  type,
  pointerType = 'mouse',
  pointerId = 1,
  x = 0,
}: {
  type: 'pointerover' | 'pointerout' | 'pointerdown' | 'pointerup' | 'pointercancel';
  pointerType?: string;
  pointerId?: number;
  x?: number;
}) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0, relatedTarget: document.body });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
}

function firePointer({
  target,
  type,
  pointerType = 'mouse',
  pointerId = 1,
  x = 0,
}: {
  target: Element;
  type: 'pointerover' | 'pointerout' | 'pointerdown' | 'pointerup' | 'pointercancel';
  pointerType?: string;
  pointerId?: number;
  x?: number;
}) {
  fireEvent(target, createPointerEvent({ type, pointerType, pointerId, x }));
}

function renderCollapsedRail(): HTMLElement {
  window.localStorage.setItem('aui-sidebar-collapsed', '1');
  render(
    <SidebarPreviewHarness>
      <SidebarLayout />
    </SidebarPreviewHarness>,
  );
  const rail = document.querySelector('[data-slot="aui_app-rail"]');
  if (!(rail instanceof HTMLElement)) throw new Error('Sidebar rail not found');
  return rail;
}

describe('SidebarLayout hover', () => {
  afterEach(() => {
    window.localStorage.removeItem('aui-sidebar-collapsed');
  });

  it('opens the collapsed rail on hover and closes it when the pointer leaves', async () => {
    const rail = renderCollapsedRail();
    expect(rail).toHaveAttribute('data-collapsed', 'true');

    firePointer({ target: rail, type: 'pointerover' });
    expect(rail).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByRole('complementary', { name: 'Recent chats' })).toBeInTheDocument();
    expect(window.localStorage.getItem('aui-sidebar-collapsed')).toBe('1');

    firePointer({ target: rail, type: 'pointerout', x: 500 });
    await waitFor(() => expect(rail).toHaveAttribute('data-collapsed', 'true'));
    expect(screen.queryByRole('complementary', { name: 'Recent chats' })).not.toBeInTheDocument();
  });

  it('pins the hover-opened rail open from its toggle', async () => {
    const rail = renderCollapsedRail();
    firePointer({ target: rail, type: 'pointerover' });

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(window.localStorage.getItem('aui-sidebar-collapsed')).toBe('0');

    firePointer({ target: rail, type: 'pointerout', x: 500 });
    await new Promise(resolve => setTimeout(resolve, 250));
    expect(rail).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument();
  });

  it('stays open while a sidebar popup is open and closes after it is dismissed', async () => {
    const rail = renderCollapsedRail();
    firePointer({ target: rail, type: 'pointerover' });
    const search = within(rail).getByRole('button', { name: 'Search chat history' });
    search.setAttribute('aria-expanded', 'true');

    firePointer({ target: rail, type: 'pointerout', x: 500 });
    await new Promise(resolve => setTimeout(resolve, 250));
    expect(rail).toHaveAttribute('data-collapsed', 'false');

    search.setAttribute('aria-expanded', 'false');
    await waitFor(() => expect(rail).toHaveAttribute('data-collapsed', 'true'));
  });

  it('opens the rail after the chat-history flyout closes under the pointer', async () => {
    const rail = renderCollapsedRail();
    fireEvent.click(screen.getByRole('button', { name: 'Open chat history' }));

    firePointer({ target: rail, type: 'pointerover' });
    expect(rail).toHaveAttribute('data-collapsed', 'true');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(rail).toHaveAttribute('data-collapsed', 'false'));
  });

  it('keeps compact controls mounted across mousedown when pinning from the rail while the flyout is open', async () => {
    const rail = renderCollapsedRail();
    fireEvent.click(screen.getByRole('button', { name: 'Open chat history' }));
    firePointer({ target: rail, type: 'pointerover' });

    const expandButton = screen.getByRole('button', { name: 'Expand sidebar' });
    firePointer({ target: expandButton, type: 'pointerdown' });
    fireEvent.mouseDown(expandButton);

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByRole('dialog', { name: 'Chat History' })).not.toBeInTheDocument();
    expect(rail).toHaveAttribute('data-collapsed', 'true');
    expect(expandButton).toBeInTheDocument();

    firePointer({ target: expandButton, type: 'pointerup' });
    fireEvent.mouseUp(expandButton);
    fireEvent.click(expandButton);

    expect(window.localStorage.getItem('aui-sidebar-collapsed')).toBe('0');
    expect(rail).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByRole('button', { name: 'Collapse sidebar' })).toBeInTheDocument();
  });

  it('delivers the click to a compact rail control after flyout dismissal before hover-opening', async () => {
    const rail = renderCollapsedRail();
    fireEvent.click(screen.getByRole('button', { name: 'Open chat history' }));
    firePointer({ target: rail, type: 'pointerover' });

    const newChatControl = screen.getByLabelText('Start new chat');
    let clicked = false;
    newChatControl.addEventListener('click', () => {
      clicked = true;
    });

    firePointer({ target: newChatControl, type: 'pointerdown' });
    fireEvent.mouseDown(newChatControl);

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByRole('dialog', { name: 'Chat History' })).not.toBeInTheDocument();
    expect(rail).toHaveAttribute('data-collapsed', 'true');
    expect(newChatControl).toBeInTheDocument();

    firePointer({ target: newChatControl, type: 'pointerup' });
    fireEvent.mouseUp(newChatControl);
    fireEvent.click(newChatControl);
    expect(clicked).toBe(true);

    await waitFor(() => expect(rail).toHaveAttribute('data-collapsed', 'false'));
    expect(window.localStorage.getItem('aui-sidebar-collapsed')).toBe('1');
  });

  it('ignores a touch release while a mouse press is active on the rail', async () => {
    const rail = renderCollapsedRail();
    fireEvent.click(screen.getByRole('button', { name: 'Open chat history' }));
    firePointer({ target: rail, type: 'pointerover' });

    const expandButton = screen.getByRole('button', { name: 'Expand sidebar' });
    firePointer({ target: expandButton, type: 'pointerdown', pointerType: 'mouse', pointerId: 1 });
    fireEvent.mouseDown(expandButton);

    firePointer({ target: document.body, type: 'pointerup', pointerType: 'touch', pointerId: 2 });
    firePointer({ target: document.body, type: 'pointercancel', pointerType: 'touch', pointerId: 2 });
    fireEvent.mouseUp(document.body);

    await new Promise(resolve => setTimeout(resolve, 20));
    expect(rail).toHaveAttribute('data-collapsed', 'true');
    expect(expandButton).toBeInTheDocument();

    firePointer({ target: expandButton, type: 'pointerup', pointerType: 'mouse', pointerId: 1 });
    fireEvent.mouseUp(expandButton);
    fireEvent.click(expandButton);

    expect(window.localStorage.getItem('aui-sidebar-collapsed')).toBe('0');
    expect(rail).toHaveAttribute('data-collapsed', 'false');
  });

  it('still hover-opens when a rail click starts and finishes before the deferred-open effect attaches', async () => {
    const rail = renderCollapsedRail();
    fireEvent.click(screen.getByRole('button', { name: 'Open chat history' }));
    const newChatControl = screen.getByLabelText('Start new chat');

    act(() => {
      rail.dispatchEvent(createPointerEvent({ type: 'pointerover', pointerId: 1 }));
      newChatControl.dispatchEvent(createPointerEvent({ type: 'pointerdown', pointerId: 1 }));
      newChatControl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      newChatControl.dispatchEvent(createPointerEvent({ type: 'pointerup', pointerId: 1 }));
      newChatControl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      newChatControl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    await waitFor(() => expect(rail).toHaveAttribute('data-collapsed', 'false'));
    expect(window.localStorage.getItem('aui-sidebar-collapsed')).toBe('1');
  });

  it('ignores touch input', () => {
    const rail = renderCollapsedRail();
    firePointer({ target: rail, type: 'pointerover', pointerType: 'touch' });
    expect(rail).toHaveAttribute('data-collapsed', 'true');
  });
});
