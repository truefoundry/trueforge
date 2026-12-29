'use client';

import { useQuery } from '@tanstack/react-query';

import { CATALOG_STALE_TIME_MS, useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useCatalogServer } from '../../server/ServerContext.js';

/** Configured providers; every Models surface reads this one cache entry so a mount never refetches the list twice. */
export function useModelProvidersQuery({ enabled }: { enabled: boolean }) {
  const { modelCatalog } = useCatalogServer();
  const queryClient = useServerQueryClient();
  return useQuery(
    {
      queryKey: queryKeys.settings.modelProviders(),
      queryFn: () => modelCatalog.listModelProviders(),
      enabled,
    },
    queryClient,
  );
}

/**
 * Providers that can be added. Provider mutations don't change it, so they leave it cached, except clearing the
 * TrueFoundry selection, after which the page lists this catalog directly.
 */
export function useModelProviderCatalogQuery({ enabled }: { enabled: boolean }) {
  const { modelCatalog } = useCatalogServer();
  const queryClient = useServerQueryClient();
  return useQuery(
    {
      queryKey: queryKeys.settings.modelProviderCatalog(),
      queryFn: () => modelCatalog.getModelProviderCatalog(),
      staleTime: CATALOG_STALE_TIME_MS,
      enabled,
    },
    queryClient,
  );
}
