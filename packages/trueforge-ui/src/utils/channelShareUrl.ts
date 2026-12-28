/** Distinct from schedules `isNew` so the two drawers do not open together. */
export const CHANNEL_IS_NEW_QUERY = 'channelIsNew';

export const CHANNEL_SHARE_CHANGE_EVENT = 'trueforge-channel-share';

export type ChannelShareSearch = {
  /** One-shot flag to open the create chat-channel drawer. */
  isNew: boolean;
};

export type ChannelShareWrite = {
  isNew?: boolean | null;
};

export function readChannelShareSearch(search: string): ChannelShareSearch {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return {
    isNew: params.get(CHANNEL_IS_NEW_QUERY) === 'true',
  };
}

export function writeChannelShareSearch(params: URLSearchParams, next: ChannelShareWrite): void {
  if (next.isNew === null || next.isNew === false) params.delete(CHANNEL_IS_NEW_QUERY);
  else if (next.isNew === true) params.set(CHANNEL_IS_NEW_QUERY, 'true');
}

export function clearChannelShareSearch(params: URLSearchParams): void {
  params.delete(CHANNEL_IS_NEW_QUERY);
}

export function replaceChannelShareSearch(next: ChannelShareWrite): string {
  const url = new URL(window.location.href);
  writeChannelShareSearch(url.searchParams, next);
  window.history.replaceState(window.history.state, '', url);
  window.dispatchEvent(new Event(CHANNEL_SHARE_CHANGE_EVENT));
  return url.search;
}
