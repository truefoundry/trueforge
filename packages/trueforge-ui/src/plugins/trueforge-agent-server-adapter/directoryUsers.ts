import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';

import type { DirectoryUser, ListResult } from '../../server/types.js';
import { toListResult } from './chatServer.js';

/** `GET /users?ids=` rejects more than 100 ids. */
const USER_LOOKUP_CHUNK = 100;

function toDirectoryUser(user: TrueForgeApi.User): DirectoryUser {
  return { id: user.id, displayName: user.displayName, email: user.email };
}

export async function usersById({
  client,
  ids,
}: {
  client: TrueForge;
  ids: string[];
}): Promise<Map<string, TrueForgeApi.User>> {
  const byId = new Map<string, TrueForgeApi.User>();
  for (let start = 0; start < ids.length; start += USER_LOOKUP_CHUNK) {
    const page = await client.users.list({ ids: ids.slice(start, start + USER_LOOKUP_CHUNK).join(',') });
    for (const user of page.data) byId.set(user.id, user);
  }
  return byId;
}

export async function searchDirectoryUsers({
  client,
  req,
}: {
  client: TrueForge;
  req: { query?: string; limit?: number; pageToken?: string };
}): Promise<ListResult<DirectoryUser>> {
  const page = await client.users.list({
    ...(req.query === undefined || req.query.length === 0 ? {} : { query: req.query }),
    ...(req.limit === undefined ? {} : { limit: req.limit }),
    ...(req.pageToken === undefined || req.pageToken.length === 0 ? {} : { pageToken: req.pageToken }),
  });
  return toListResult(page, toDirectoryUser);
}
