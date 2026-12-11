import { cn } from '../../atoms/lib/cn.js';
import { Icon } from '../../icons/Icon.js';
import type { AutoRoutingCategory } from '../../server/types.js';
import { AUTO_ROUTING_TIERS, tierLabel } from './autoRoutingTiers.js';

/** A tier's column of a model's row: a green check when the model serves the tier, a muted dash when it does not. */
function TierCellView({
  category,
  covered,
  className,
}: {
  category: AutoRoutingCategory;
  covered: boolean;
  className: string;
}) {
  const label = tierLabel(category);
  return (
    <div
      role="img"
      aria-label={covered ? `Covers ${label}` : `Does not cover ${label}`}
      className={cn('flex items-center justify-center', className)}
    >
      {covered ? (
        <span
          aria-hidden
          className="bg-success-bg text-success-text flex size-4 items-center justify-center rounded-full"
        >
          <Icon name="check" size="0.75rem" />
        </span>
      ) : (
        <span aria-hidden className="bg-secondary-bg/60 flex size-4 items-center justify-center rounded-md">
          <span className="bg-text-secondary/50 h-0.5 w-2 rounded-full" />
        </span>
      )}
    </div>
  );
}

/** One grid cell per tier for a model; `className` sets the row height. */
export function TierCells({
  categories,
  className,
}: {
  categories: readonly AutoRoutingCategory[];
  className: string;
}) {
  return AUTO_ROUTING_TIERS.map(tier => (
    <TierCellView key={tier} category={tier} covered={categories.includes(tier)} className={className} />
  ));
}

/** One header cell per tier, for the grid the model rows use. */
export function TierColumnHeaders() {
  return AUTO_ROUTING_TIERS.map(tier => (
    <div key={tier} className="whitespace-nowrap text-center text-text-primary">
      {tierLabel(tier)}
    </div>
  ));
}
