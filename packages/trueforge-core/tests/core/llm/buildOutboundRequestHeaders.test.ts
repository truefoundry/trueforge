import type { AgentMetadata } from '../../../src/core/llm/ILLM';
import { buildOutboundRequestHeaders } from '../../../src/core/llm/VercelAILLM';

const METADATA: AgentMetadata = { 'tfg.thread_id': 'main', 'tfg.usage_reason': 'session' };

describe('buildOutboundRequestHeaders', () => {
  it('merges client and per-call headers for non-TrueFoundry providers', () => {
    expect(
      buildOutboundRequestHeaders({
        providerType: 'openai',
        clientHeaders: { Authorization: 'Bearer a', 'X-Custom': '1' },
        metadata: METADATA,
        options: { headers: { 'X-Custom': '2', 'X-Extra': '3' } },
      }),
    ).toEqual({
      Authorization: 'Bearer a',
      'X-Custom': '2',
      'X-Extra': '3',
    });
  });

  it('ignores metadata for non-TrueFoundry providers', () => {
    expect(
      buildOutboundRequestHeaders({
        providerType: 'openai',
        clientHeaders: {},
        metadata: METADATA,
        options: undefined,
      }),
    ).toEqual({});
  });

  it('stamps TrueFoundry anthropic-beta and forward-pings', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: { Authorization: 'Bearer a' },
      metadata: METADATA,
      options: undefined,
    });
    expect(headers).toMatchObject({
      Authorization: 'Bearer a',
      'anthropic-beta': 'fine-grained-tool-streaming-2025-05-14',
      'x-tfy-forward-pings': 'true',
    });
  });

  it('folds call metadata into an existing x-tfy-metadata header', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: {
        'x-tfy-metadata': JSON.stringify({
          'tfg.session_id': 'sess-1',
          env: 'prod',
        }),
      },
      metadata: METADATA,
      options: undefined,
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
      metadata: METADATA,
      options: undefined,
    });
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual(METADATA);
  });

  it('sends extra tags alongside the required ones', () => {
    const headers = buildOutboundRequestHeaders({
      providerType: 'truefoundry',
      clientHeaders: {},
      metadata: { ...METADATA, 'tfg.model_type': 'auto' },
      options: undefined,
    });
    expect(JSON.parse(headers['x-tfy-metadata'] ?? '')).toEqual({ ...METADATA, 'tfg.model_type': 'auto' });
  });
});
