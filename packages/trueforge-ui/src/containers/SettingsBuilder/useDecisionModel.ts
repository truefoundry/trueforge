'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';

import { CATALOG_STALE_TIME_MS, useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import {
  useOptionalCatalogServer,
  useServerCapabilities,
  useServerCapabilitiesSettled,
} from '../../server/ServerContext.js';
import type { DecisionModelBase, DecisionModelCatalogEntry, DecisionModelCatalogServer } from '../../server/types.js';

/**
 * The decision-model port, or null when the host has none or the caller may not manage it. Unsettled
 * capabilities count as closed so no call goes out before the answer is known.
 */
export function useDecisionModelServer(): DecisionModelCatalogServer | null {
  const catalog = useOptionalCatalogServer();
  const settled = useServerCapabilitiesSettled();
  const section = useServerCapabilities()?.settings?.decisionModels;
  // A host that never reports the section has no decision model to manage, unlike the other sections.
  const open = settled && section?.enabled === true && section.manageProviders;
  return open ? (catalog?.decisionModelCatalog ?? null) : null;
}

/** Every configured decision model; the one with `isDefault` is what Auto uses. */
export function useDecisionModelsQuery(server: DecisionModelCatalogServer | null): UseQueryResult<DecisionModelBase[]> {
  const queryClient = useServerQueryClient();
  return useQuery(
    {
      queryKey: queryKeys.settings.decisionModels(),
      queryFn: () =>
        server === null ? Promise.reject(new Error('Decision model is not configured.')) : server.listDecisionModels(),
      enabled: server !== null,
    },
    queryClient,
  );
}

export function useDecisionModelCatalogQuery(
  server: DecisionModelCatalogServer | null,
): UseQueryResult<DecisionModelCatalogEntry[]> {
  const queryClient = useServerQueryClient();
  return useQuery(
    {
      queryKey: queryKeys.settings.decisionModelCatalog(),
      queryFn: () =>
        server === null
          ? Promise.reject(new Error('Decision model is not configured.'))
          : server.getDecisionModelCatalog(),
      enabled: server !== null,
      staleTime: CATALOG_STALE_TIME_MS,
    },
    queryClient,
  );
}
