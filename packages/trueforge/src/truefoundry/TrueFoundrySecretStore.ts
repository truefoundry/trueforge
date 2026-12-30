import { LRUCache } from 'lru-cache';
import type { RequestContext } from '../auth/identity';
import {
  isSecretRef,
  SECRET_REF_PREFIX,
  SecretRejectedError,
  type ISecretStore,
  type ListSecretsInput,
} from '../db/secretStore';
import type { Secret } from '../schemas/secret';
import { toRedactedSecretValue } from '../utils/secretRedaction';
import { callerAccessToken } from './accessToken';
import type { TrueFoundryServiceFoundryServerClient } from './TrueFoundryServiceFoundryServerClient';

/** How long a rotated or deleted secret may keep its old value. */
const SECRET_VALUE_TTL_MS = 60 * 1000;
const SECRET_VALUE_CACHE_MAX = 500;

type SecretsClient = Pick<
  TrueFoundryServiceFoundryServerClient,
  'listSecretFqns' | 'canReadSecrets' | 'getSecretValues'
>;

/** `tenant:group:key` without the tenant, which is always the caller's own. */
function toSecret(fqn: string): Secret {
  return {
    ref: `${SECRET_REF_PREFIX}${fqn}`,
    name: fqn.slice(fqn.indexOf(':') + 1),
    provider: { type: 'truefoundry' },
  };
}

function cacheKey({ tenant_id, ref }: { tenant_id: string; ref: string }): string {
  return JSON.stringify([tenant_id, ref]);
}

/** Secret fields hold `tfy-secret://` references to secrets kept in ServiceFoundry. */
export class TrueFoundrySecretStore implements ISecretStore {
  readonly #client: SecretsClient;
  /** Concurrent lookups of one secret share a request; failures are not cached. */
  readonly #values: LRUCache<string, string, { tenant_id: string; ref: string }>;

  constructor(client: SecretsClient) {
    this.#client = client;
    this.#values = new LRUCache({
      max: SECRET_VALUE_CACHE_MAX,
      ttl: SECRET_VALUE_TTL_MS,
      fetchMethod: async (_key, _stale, { context: { tenant_id, ref } }) =>
        (await client.getSecretValues({ tenantName: tenant_id, refs: [ref] }))?.[0],
    });
  }

  async listSecrets({ context, query, limit, offset }: ListSecretsInput): Promise<{ data: Secret[]; total: number }> {
    const fqns = await this.#client.listSecretFqns({ accessToken: await callerAccessToken(context)() });
    const needle = query?.toLowerCase() ?? '';
    const matches = fqns
      .map(toSecret)
      .filter(secret => secret.name.toLowerCase().includes(needle))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { data: matches.slice(offset, offset + limit), total: matches.length };
  }

  async getSecret({ context, field: ref }: { context: RequestContext; field: string }): Promise<Secret> {
    if (!isSecretRef(ref)) {
      throw new SecretRejectedError(`Secrets must be TrueFoundry secret references (${SECRET_REF_PREFIX}…)`);
    }
    const fqn = ref.slice(SECRET_REF_PREFIX.length);
    // Values are read with the service key, so this is the only check that the caller may use the secret.
    const readable = await this.#client.canReadSecrets({
      accessToken: await callerAccessToken(context)(),
      fqns: [fqn],
    });
    if (!readable) {
      throw new SecretRejectedError(`Secret ${ref} does not exist, or you cannot read its value`);
    }
    // So a secret rotated just before saving is checked with its new value. `has` skips lookups still in flight.
    const key = cacheKey({ tenant_id: context.tenant_id, ref });
    if (this.#values.has(key)) {
      this.#values.delete(key);
    }
    return toSecret(fqn);
  }

  async getSecretValue({ tenant_id, field }: { tenant_id: string; field: string }): Promise<string> {
    // Saved before references were required.
    if (!isSecretRef(field)) {
      return field;
    }
    const value = await this.#values.fetch(cacheKey({ tenant_id, ref: field }), { context: { tenant_id, ref: field } });
    if (value === undefined) {
      throw new SecretRejectedError(`Secret ${field} does not exist or has no value`);
    }
    return value;
  }

  /** References reveal nothing, so they are shown as they are; values stored before references are redacted. */
  toWireSecret(field: string): string {
    return isSecretRef(field) ? field : toRedactedSecretValue(field);
  }
}
