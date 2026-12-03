import { buildOutboundRequestHeaders } from '../../../src/core/llm/VercelAILLM';

describe('buildOutboundRequestHeaders', () => {
  it('merges client and per-call headers for non-TrueFoundry providers', () => {
    expect(
      buildOutboundRequestHeaders({
        providerType: 'openai',
        clientHeaders: { Authorization: 'Bearer a', 'X-Custom': '1' },
        options: { reason: 'session', headers: { 'X-Custom': '2', 'X-Extra': '3' } },
      }),
    ).toEqual({
      Authorization: 'Bearer a',
      'X-Custom': '2',
      'X-Extra': '3',
    });
  });

  it('ignores metadata and reason for non-TrueFoundry providers', () => {
    expect(
      buildOutboundRequestHeaders({
        providerType: 'openai',
        clientHeaders: {},
        options: { reason: 'compaction', metadata: { 'tfg.thread_id': 'main' } },
      }),
    ).toEqual({});
  });

  it('stamps TrueFoundry anthropic-beta and forward-pings', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: { Authorization: 'Bearer a' },
      options: { reason: 'session' },
    });
    expect(headers).toMatchObject({
      Authorization: 'Bearer a',
      'anthropic-beta': 'fine-grained-tool-streaming-2025-05-14',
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
      options: { reason: 'session', metadata: { 'tfg.thread_id': 'main' } },
    });
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual({
      'tfg.session_id': 'sess-1',
      env: 'prod',
      'tfg.thread_id': 'main',
      'tfg.model_usage_reason': 'session',
    });
    expect(headers['x-tfy-forward-pings']).toBe('true');
  });

  it('creates x-tfy-metadata with the call reason when the client had none', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: {},
      options: { reason: 'auto_selection' },
    });
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual({ 'tfg.model_usage_reason': 'auto_selection' });
  });

  it('folds tfg.model_selection into x-tfy-metadata', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: {},
      options: {
        reason: 'session',
        metadata: {
          'tfg.thread_id': 'main',
          'tfg.model_selection': 'auto',
        },
      },
    });
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual({
      'tfg.thread_id': 'main',
      'tfg.model_selection': 'auto',
      'tfg.model_usage_reason': 'session',
    });
  });
});
