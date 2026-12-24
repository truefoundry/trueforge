import type { ChannelStatus } from '../../server/types.js';
import { Badge } from '../primitives/Badge.js';

export function ChannelStatusBadge({ status }: { status: ChannelStatus }) {
  const active = status === 'active';
  return (
    <Badge variant={active ? 'success' : 'warning'} shape="pill" size="md" dot>
      {active ? 'Live' : 'Paused'}
    </Badge>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ChannelStatusBadge: typeof ChannelStatusBadge;
  }
}
