import { HTTPException } from 'hono/http-exception';
import type { Logger } from 'winston';
import type { RequestContext } from '../auth/identity';
import type { AgentRecord } from '../db/agentStore';
import {
  flattenProviderModels,
  type CreateModelProviderInput,
  type DeleteModelProviderInput,
  type GetModelProviderForUpdateInput,
  type GetModelProviderInput,
  type IModelProviderStore,
  type ListModelProvidersInput,
  type ModelInfo,
  type ModelProviderRecord,
  type UpsertModelProviderInput,
} from '../db/modelProviderStore';
import type { TurnMetadata } from '../db/turnMetadata';
import { describeAutoRoutingSupport } from '../runtime/autoModelRouting';
import type { CatalogTrueFoundryModelProvider } from '../schemas/modelCatalog';
import type { ModelProviderManifest } from '../schemas/modelProvider';
import {
  accessTokenForRequest,
  actorAuthorizationHeaders,
  asTrueFoundryRequestContext,
  type ResolveGatewayAuthorization,
  type ResolveServiceFoundryAuthorization,
} from './accessToken';
import { gatewayMetadataHeadersForTurn } from './gatewayMetadata';
import {
  filterEnvModels,
  mapEnabledModels,
  resolveDefaultGatewayUrl,
  type TrueFoundryEnabledModel,
} from './mapEnabledModels';
import {
  TrueFoundryServiceFoundryServerClient,
  type ProviderIntegrationFilter,
} from './TrueFoundryServiceFoundryServerClient';

/** Account names travel in the query string, so a larger selection reads the full list instead. */
const MAX_ACCOUNTS_IN_FILTER = 50;

/** One read of the caller's gateway: provider records, and the parsed models they're built from. */
export interface GatewaySnapshot {
  records: ModelProviderRecord[];
  models: TrueFoundryEnabledModel[];
  gatewayUrl: string;
  accessToken: string;
}

export class TrueFoundryModelProviderStore<TTransaction = never> implements IModelProviderStore<TTransaction> {
  readonly #inner: IModelProviderStore<TTransaction>;
  readonly #client: TrueFoundryServiceFoundryServerClient;
  readonly #resolveServiceFoundryAuthorization: ResolveServiceFoundryAuthorization;
  readonly #resolveGatewayAuthorization: ResolveGatewayAuthorization;

  constructor(input: {
    inner: IModelProviderStore<TTransaction>;
    client: TrueFoundryServiceFoundryServerClient;
    requestContext: RequestContext;
    agent: AgentRecord | undefined;
    logger: Logger;
  }) {
    this.#inner = input.inner;
    this.#client = input.client;
    const tokens = accessTokenForRequest({
      client: input.client,
      requestContext: asTrueFoundryRequestContext(input.requestContext),
      agent: input.agent,
      logger: input.logger,
    });
    this.#resolveServiceFoundryAuthorization = tokens.resolveServiceFoundryAuthorization;
    this.#resolveGatewayAuthorization = tokens.resolveGatewayAuthorization;
  }

  /** Empty when nothing is stored (no selection shown); access still comes from listModels. */
  async listProviders(input: ListModelProvidersInput, transaction?: TTransaction): Promise<ModelProviderRecord[]> {
    const persisted = await this.listSelection(input, transaction);
    if (persisted.length === 0) {
      return [];
    }
    const gateway = await this.#records({
      tenant_id: input.tenant_id,
      ...(persisted.length <= MAX_ACCOUNTS_IN_FILTER
        ? { filter: { provider_account_names: persisted.map(row => row.name) } }
        : {}),
    });
    return this.describeSelection({ rows: persisted, gateway });
  }

  /** Everything the caller can reach in the gateway. Slow: it calls ServiceFoundry, so never inside a transaction. */
  loadGateway(input: ListModelProvidersInput): Promise<GatewaySnapshot> {
    return this.#records({ tenant_id: input.tenant_id });
  }

  /** Fills stored selection rows, which hold only names, with the gateway's details. */
  describeSelection({
    rows,
    gateway,
  }: {
    rows: ModelProviderRecord[];
    gateway: GatewaySnapshot;
  }): ModelProviderRecord[] {
    const gatewayByFqn = new Map(gateway.models.map(model => [`${model.accountName}/${model.modelName}`, model]));
    return rows.map(record => {
      if (record.manifest.type !== 'truefoundry') {
        return record;
      }
      const unavailableModels: string[] = [];
      const models = record.manifest.models.map(model => {
        const gatewayModel = gatewayByFqn.get(`${record.name}/${model.name}`);
        // A selected model the gateway dropped stays listed so an admin can still see and remove it.
        if (gatewayModel === undefined) {
          unavailableModels.push(model.name);
          return model;
        }
        return {
          name: gatewayModel.modelName,
          model_id: `${gatewayModel.accountName}/${gatewayModel.modelName}`,
          properties: gatewayModel.properties,
          ...(gatewayModel.canonical_model === undefined ? {} : { canonical_model: gatewayModel.canonical_model }),
        };
      });
      return {
        ...record,
        manifest: {
          type: 'truefoundry',
          name: record.manifest.name,
          base_url: gateway.gatewayUrl,
          models,
        },
        gateway_token: gateway.accessToken,
        ...(unavailableModels.length > 0 ? { unavailable_models: unavailableModels } : {}),
      };
    });
  }

  /**
   * The stored TrueFoundry selection rows. Other provider rows are not a selection, so a leftover one cannot hide
   * gateway models. Makes no gateway call, so it is safe to use inside a transaction.
   */
  async listSelection(input: ListModelProvidersInput, transaction?: TTransaction): Promise<ModelProviderRecord[]> {
    const rows = await this.#inner.listProviders(input, transaction);
    return rows.filter(row => row.manifest.type === 'truefoundry');
  }

  async getProvider(
    input: GetModelProviderInput,
    transaction?: TTransaction,
  ): Promise<ModelProviderRecord | undefined> {
    const [persisted, gateway] = await Promise.all([
      this.listSelection({ tenant_id: input.tenant_id }, transaction),
      this.#records({
        tenant_id: input.tenant_id,
        filter: { provider_account_name: input.name, name: input.model_name },
      }),
    ]);
    if (persisted.length > 0) {
      const selected = persisted.some(
        row => row.name === input.name && row.manifest.models.some(model => model.name === input.model_name),
      );
      if (!selected) {
        return undefined;
      }
    }
    return gateway.records.find(record => record.name === input.name);
  }

  getProviderForUpdate(
    input: GetModelProviderForUpdateInput,
    transaction: TTransaction,
  ): Promise<ModelProviderRecord | undefined> {
    return this.#inner.getProviderForUpdate(input, transaction);
  }

  createProvider(input: CreateModelProviderInput, transaction?: TTransaction): Promise<ModelProviderRecord> {
    return this.#inner.createProvider({ ...input, manifest: toStoredManifest(input.manifest) }, transaction);
  }

  upsertProvider(input: UpsertModelProviderInput, transaction?: TTransaction): Promise<ModelProviderRecord> {
    return this.#inner.upsertProvider({ ...input, manifest: toStoredManifest(input.manifest) }, transaction);
  }

  deleteProvider(input: DeleteModelProviderInput, transaction?: TTransaction): Promise<boolean> {
    return this.#inner.deleteProvider(input, transaction);
  }

  async listModels(input: ListModelProvidersInput, transaction?: TTransaction): Promise<ModelInfo[]> {
    const [persisted, gateway] = await Promise.all([
      this.listSelection(input, transaction),
      this.#records({ tenant_id: input.tenant_id }),
    ]);
    const listed = flattenProviderModels(gateway.records);
    const infoByName = new Map(
      gateway.models.map(model => [
        `${model.accountName}/${model.modelName}`,
        {
          cost: model.cost,
          ...(model.canonical_model === undefined ? {} : { canonical_model: model.canonical_model }),
        },
      ]),
    );
    const enriched = listed.map(model => ({ ...model, ...infoByName.get(model.name) }));
    if (persisted.length === 0) {
      return enriched;
    }
    const selectedNames = new Set(
      persisted.flatMap(row => row.manifest.models.map(model => `${row.name}/${model.name}`)),
    );
    return enriched.filter(model => selectedNames.has(model.name));
  }

  /** Full caller-accessible gateway catalog, unfiltered by DB selection (for the Settings picker). */
  async listGatewayCatalog(input: ListModelProvidersInput): Promise<CatalogTrueFoundryModelProvider[]> {
    const { models } = await this.#records({ tenant_id: input.tenant_id });
    return groupModelsByAccount(models).map(([accountName, accountModels]) => ({
      type: 'truefoundry' as const,
      name: accountName,
      models: accountModels.map(model => ({
        name: model.modelName,
        model_id: `${model.accountName}/${model.modelName}`,
        properties: {
          ...model.properties,
          auto_routing: describeAutoRoutingSupport({
            name: `${model.accountName}/${model.modelName}`,
            canonical_model: model.canonical_model,
            cost: model.cost,
          }),
        },
        ...(model.canonical_model === undefined ? {} : { canonical_model: model.canonical_model }),
      })),
    }));
  }

  async resolveInvokeHeaders(input: {
    record: ModelProviderRecord;
    turnMetadata?: TurnMetadata;
  }): Promise<Record<string, string>> {
    void input.record;
    const authorization = await this.#resolveGatewayAuthorization();
    return {
      ...actorAuthorizationHeaders(authorization),
      ...gatewayMetadataHeadersForTurn(input.turnMetadata),
    };
  }

  async #records(input: { tenant_id: string; filter?: ProviderIntegrationFilter }): Promise<GatewaySnapshot> {
    const [serviceFoundryAccessToken, gatewayAuthorization] = await Promise.all([
      this.#resolveServiceFoundryAuthorization(),
      this.#resolveGatewayAuthorization(),
    ]);
    const [integrations, installations] = await Promise.all([
      this.#client.listProviderIntegrations({
        accessToken: serviceFoundryAccessToken,
        ...(input.filter !== undefined ? { filter: input.filter } : {}),
      }),
      this.#client.listGatewayInstallations(serviceFoundryAccessToken),
    ]);
    const gatewayUrl = resolveDefaultGatewayUrl(installations);
    const models = filterEnvModels({
      tenant_id: input.tenant_id,
      models: mapEnabledModels({ integrations }),
    });
    const records = toRecords({
      tenant_id: input.tenant_id,
      gatewayUrl,
      accessToken: gatewayAuthorization.subjectToken,
      models,
    });
    return { records, models, gatewayUrl, accessToken: gatewayAuthorization.subjectToken };
  }
}

function toRecords(input: {
  tenant_id: string;
  gatewayUrl: string;
  accessToken: string;
  models: TrueFoundryEnabledModel[];
}): ModelProviderRecord[] {
  const now = new Date().toISOString();
  return groupModelsByAccount(input.models).map(([accountName, models]) => ({
    tenant_id: input.tenant_id,
    name: accountName,
    manifest: toManifest({ accountName, models, gatewayUrl: input.gatewayUrl }),
    gateway_token: input.accessToken,
    created_at: now,
    updated_at: now,
  }));
}

/** Gateway accounts in name order, each with its models. */
function groupModelsByAccount(models: TrueFoundryEnabledModel[]): [string, TrueFoundryEnabledModel[]][] {
  const byAccount = new Map<string, TrueFoundryEnabledModel[]>();
  for (const model of models) {
    const existing = byAccount.get(model.accountName);
    if (existing === undefined) {
      byAccount.set(model.accountName, [model]);
    } else {
      existing.push(model);
    }
  }
  return [...byAccount.entries()].sort(([left], [right]) => left.localeCompare(right));
}

function toStoredManifest(manifest: ModelProviderManifest): ModelProviderManifest {
  if (manifest.type !== 'truefoundry') {
    throw new HTTPException(400, {
      message: 'Only truefoundry model providers can be configured in TrueFoundry mode.',
    });
  }
  return {
    type: 'truefoundry',
    name: manifest.name,
    models: manifest.models.map(model => ({
      name: model.name,
      model_id: `${manifest.name}/${model.name}`,
      properties: {},
    })),
  };
}

function toManifest(input: {
  accountName: string;
  models: TrueFoundryEnabledModel[];
  gatewayUrl: string;
}): ModelProviderManifest {
  return {
    type: 'truefoundry',
    name: input.accountName,
    base_url: input.gatewayUrl,
    models: input.models.map(model => ({
      name: model.modelName,
      model_id: `${model.accountName}/${model.modelName}`,
      properties: model.properties,
    })),
  };
}
