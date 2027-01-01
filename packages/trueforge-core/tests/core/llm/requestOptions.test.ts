import { type AgentMetadata, buildOutboundRequestHeaders } from '../../../src/core/llm/requestOptions';

const METADATA: AgentMetadata = { 'tfg.thread_id': 'main', 'tfg.usage_reason': 'compaction' };

describe('buildOutboundRequestHeaders', () => {
  it('merges client and per-call headers for non-TrueFoundry providers', () => {
    expect(
      buildOutboundRequestHeaders({
        providerType: 'openai',
        clientHeaders: { Authorization: 'Bearer a', 'X-Custom': '1' },
        options: { headers: { 'X-Custom': '2', 'X-Extra': '3' } },
      }),
    ).toEqual({
      Authorization: 'Bearer a',
      'X-Custom': '2',
      'X-Extra': '3',
    });
  });

  it('sends only the id tags as x-tfg-* headers to non-TrueFoundry providers', () => {
    expect(
      buildOutboundRequestHeaders({
        providerType: 'openai',
        clientHeaders: {},
        options: {
          metadata: {
            ...METADATA,
            'tfg.session_id': 'sess-1',
            'tfg.turn_id': 'turn-1',
            'tfg.agent_id': 'agent-1',
            'tfg.agent_name': 'support-bot',
            'tfg.model_type': 'auto',
          },
        },
      }),
    ).toEqual({
      'x-tfg-session-id': 'sess-1',
      'x-tfg-turn-id': 'turn-1',
      'x-tfg-thread-id': 'main',
      'x-tfg-agent-id': 'agent-1',
    });
  });

  it('sends the ids to TrueFoundry only in x-tfy-metadata, not as x-tfg-* headers', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: {},
      options: { metadata: { ...METADATA, 'tfg.session_id': 'sess-1' } },
    });
    expect(Object.keys(headers).filter(key => key.startsWith('x-tfg-'))).toEqual([]);
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual({ ...METADATA, 'tfg.session_id': 'sess-1' });
  });

  it('stamps TrueFoundry anthropic-beta and forward-pings', () => {
    expect(
      buildOutboundRequestHeaders({
        providerType: 'truefoundry',
        clientHeaders: { Authorization: 'Bearer a' },
        options: undefined,
      }),
    ).toEqual({
      Authorization: 'Bearer a',
      'anthropic-beta': 'fine-grained-tool-streaming-2025-05-14,thinking-binding-controls-2026-08-01',
      'x-tfy-forward-pings': 'true',
    });
  });

  it('folds per-call metadata into an existing x-tfy-metadata header', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: {
        'x-tfy-metadata': JSON.stringify({
          'tfg.session_id': 'sess-1',
          env: 'prod',
        }),
      },
      options: { metadata: METADATA },
    });
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual({
      'tfg.session_id': 'sess-1',
      env: 'prod',
      ...METADATA,
    });
    expect(headers['x-tfy-forward-pings']).toBe('true');
  });

  it('creates x-tfy-metadata when the client had none', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: {},
      options: { metadata: METADATA },
    });
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual(METADATA);
  });

  it('folds tfg.model_type into x-tfy-metadata', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: {},
      options: {
        metadata: {
          ...METADATA,
          'tfg.model_type': 'auto',
        },
      },
    });
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual({
      ...METADATA,
      'tfg.model_type': 'auto',
    });
  });
});
