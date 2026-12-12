/**
 * Extra capabilities to add to the agent's capabilities list.
 * Implementations: EmptyCapabilitiesStore and InlineCapabilitiesStore (`x-tfg-tools`).
 */
import type { AgentCapability } from '@truefoundry/trueforge-core/core';

export interface ICapabilitiesStore {
  /** Fresh instances on every call. Empty when this turn mounts no header tools. */
  list(): AgentCapability[];
}

/** Schedules and turns with no `x-tfg-tools` mount nothing. */
export class EmptyCapabilitiesStore implements ICapabilitiesStore {
  list(): AgentCapability[] {
    return [];
  }
}

/** Capabilities a saved agent brings to every session it runs in (e.g. posting as its Slack bot). */
export type ResolveAgentCapabilities = (input: {
  tenant_id: string;
  agent_id: string;
  session_id: string;
}) => Promise<ICapabilitiesStore>;

export function combineCapabilitiesStores(stores: ICapabilitiesStore[]): ICapabilitiesStore {
  return { list: () => stores.flatMap(store => store.list()) };
}
