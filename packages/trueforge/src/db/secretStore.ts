import type { RequestContext } from '../auth/identity';
import type { Secret } from '../schemas/secret';
import { toRedactedSecretValue } from '../utils/secretRedaction';

export const SECRET_REF_PREFIX = 'tfy-secret://';

export function isSecretRef(value: string): boolean {
  return value.startsWith(SECRET_REF_PREFIX);
}

export interface ListSecretsInput {
  context: RequestContext;
  /** Case-insensitive substring on the secret name. */
  query: string | undefined;
  limit: number;
  offset: number;
}

/** A secret that cannot be used: the wrong form for this deployment, not readable by the caller, or without a value. */
export class SecretRejectedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SecretRejectedError';
  }
}

/** Turns the content of a secret field into the secret itself. */
export interface ISecretStore {
  /** Searches first, then paginates; `total` counts all matches. undefined when there is no secret store. */
  listSecrets(input: ListSecretsInput): Promise<{ data: Secret[]; total: number } | undefined>;
  /**
   * The secret a field names, after checking that the caller's own access lets them read its value. undefined when
   * the field is the value itself.
   * @throws {SecretRejectedError} when the caller may not use it, or the field has the wrong form
   */
  getSecret(input: { context: RequestContext; field: string }): Promise<Secret | undefined>;
  /**
   * Value behind a secret field. Does no permission check: call `getSecret` first for a field a caller sends.
   * @throws {SecretRejectedError} when the secret has no value
   */
  getSecretValue(input: { tenant_id: string; field: string }): Promise<string>;
  /** A stored secret field as responses show it: never the value itself. */
  toWireSecret(field: string): string;
}

/** Standalone and OIDC: secret fields hold the values. */
export class PlainSecretStore implements ISecretStore {
  listSecrets(): Promise<undefined> {
    return Promise.resolve(undefined);
  }

  getSecret({ field }: { field: string }): Promise<undefined> {
    return isSecretRef(field)
      ? Promise.reject(new SecretRejectedError('Secret references are not supported here; send the secret value'))
      : Promise.resolve(undefined);
  }

  getSecretValue({ field }: { field: string }): Promise<string> {
    return Promise.resolve(field);
  }

  toWireSecret(field: string): string {
    return toRedactedSecretValue(field);
  }
}
