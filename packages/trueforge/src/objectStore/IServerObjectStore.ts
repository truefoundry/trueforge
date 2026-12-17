import type { IObjectStore } from '@truefoundry/trueforge-core/core';

/** Object store with the server-only operations agent tools do not get. */
export interface IServerObjectStore extends IObjectStore {
  /** Deletes every file whose path starts with `prefix`. */
  deleteObjects(input: { prefix: string }): Promise<void>;
}
