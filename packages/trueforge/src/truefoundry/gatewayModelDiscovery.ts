/**
 * Model discovery for a standalone `truefoundry` provider: reads the TrueFoundry AI gateway's
 * OpenAI-compatible `GET {base_url}/models` so the model list does not have to be written by hand.
 * TrueFoundry mode does not need this; it builds its list from ServiceFoundry integrations.
 */
import { NameSchema } from '../schemas/common';
import type { ModelProviderManifest } from '../schemas/modelProvider';

type ConfiguredModel = ModelProviderManifest['models'][number];

export class GatewayModelDiscoveryError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'GatewayModelDiscoveryError';
  }
}

const MAX_NAME_LENGTH = 64;

/** Hyphen-only name for a gateway id: `tfy-managed/gpt-6.2-sol` → `gpt-6-2-sol`; undefined if none fits. */
export function gatewayModelName(id: string): string | undefined {
  const name = id
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_NAME_LENGTH)
    .replace(/-+$/, '');
  return NameSchema.safeParse(name).success ? name : undefined;
}

/**
 * Chat models from a gateway `/models` body, in gateway order. Keeps models whose `model_types`
 * include `chat` (or are not given) and whose `status` is `active` (or not given). Each gets the
 * gateway id as `model_id` and a hyphen-only `name` from the part after the account. When that part
 * is not a valid name (e.g. it starts with a digit) or another account already uses it, the name
 * comes from the whole id instead.
 */
export function toConfiguredModels(body: unknown): ConfiguredModel[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    throw new GatewayModelDiscoveryError('the response has no "data" list of models');
  }
  const models: ConfiguredModel[] = [];
  const names = new Set<string>();
  for (const item of data as unknown[]) {
    const entry = item as { id?: unknown; model_types?: unknown; status?: unknown } | null;
    if (typeof entry?.id !== 'string' || entry.id.length === 0) {
      continue;
    }
    const types = entry.model_types;
    if (Array.isArray(types) && !types.includes('chat')) {
      continue;
    }
    if (entry.status !== undefined && entry.status !== 'active') {
      continue;
    }
    const slash = entry.id.indexOf('/');
    const candidates = [gatewayModelName(entry.id.slice(slash + 1)), gatewayModelName(entry.id)];
    const name = candidates.find(candidate => candidate !== undefined && !names.has(candidate));
    if (name === undefined) {
      continue;
    }
    names.add(name);
    models.push({ model_id: entry.id, name, properties: {} });
  }
  return models;
}

export async function discoverGatewayModels({
  baseUrl,
  apiKey,
  fetchImpl = fetch,
  timeoutMs = 15_000,
}: {
  baseUrl: string;
  apiKey: string | undefined;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<ConfiguredModel[]> {
  const url = `${baseUrl.replace(/\/+$/, '')}/models`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: apiKey === undefined ? {} : { authorization: `Bearer ${apiKey}` },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new GatewayModelDiscoveryError(`Could not list models from ${url}`, { cause: error });
  }
  if (!response.ok) {
    throw new GatewayModelDiscoveryError(`Could not list models from ${url}: HTTP ${String(response.status)}`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    throw new GatewayModelDiscoveryError(`Could not list models from ${url}: the response is not JSON`, {
      cause: error,
    });
  }
  try {
    return toConfiguredModels(body);
  } catch (error) {
    throw new GatewayModelDiscoveryError(`Could not list models from ${url}: ${(error as Error).message}`, {
      cause: error,
    });
  }
}
