import type { TrueForge } from '@truefoundry/trueforge-sdk';

import type { PermissionsServer } from '../../server/types.js';
import { createTrueForgeClient, type CreateTrueForgeClientOptions } from './client.js';

export type CreateHarnessPermissionsServerOptions = CreateTrueForgeClientOptions & {
  client?: TrueForge;
};

export function createHarnessPermissionsServer(options: CreateHarnessPermissionsServerOptions = {}): PermissionsServer {
  const client = options.client ?? createTrueForgeClient(options);
  return {
    listPermissions: async request => {
      const {
        data: [data],
      } = await client.internal.listPermissions({ resources: [request] });
      if (data === undefined) {
        throw new Error(`list-permissions returned no entry for ${request.resourceType}`);
      }
      return { data };
    },
  };
}
