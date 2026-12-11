import type { TrueForge } from '@truefoundry/trueforge-sdk';

import type { PermissionResourceType, PermissionsServer } from '../../server/types.js';
import { createTrueForgeClient, type CreateTrueForgeClientOptions } from './client.js';

export type CreateHarnessPermissionsServerOptions = CreateTrueForgeClientOptions & {
  client?: TrueForge;
};

function toSdkPermissionResourceType(
  resourceType: PermissionResourceType,
): Exclude<PermissionResourceType, 'artifact'> | null {
  switch (resourceType) {
    case 'agent':
    case 'schedule':
    case 'session':
    case 'tenant':
    case 'sandbox_environment':
      return resourceType;
    case 'artifact':
      return null;
  }
}

export function createHarnessPermissionsServer(options: CreateHarnessPermissionsServerOptions = {}): PermissionsServer {
  const client = options.client ?? createTrueForgeClient(options);
  return {
    listPermissions: async request => {
      const resourceType = toSdkPermissionResourceType(request.resourceType);
      if (resourceType == null) {
        return { data: { type: request.resourceType, permissions: {} } };
      }
      return client.internal.listPermissions({ resourceType, resourceIds: request.resourceIds });
    },
  };
}
