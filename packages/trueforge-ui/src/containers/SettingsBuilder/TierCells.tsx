import { cn } from '../../atoms/lib/cn.js';
import type { AutoRoutingCategory } from '../../server/types.js';
import { AUTO_ROUTING_TIERS, tierCells, tierLabel, type TierCell } from './autoRoutingTiers.js';

/** A tier's column of a model's row: the covered stretch is a bar through its dots, which are bigger at the ends. */
function TierCellView({
  cell,
  index,
  previous,
  className,
}: {
  cell: TierCell;
  index: number;
  previous: TierCell | undefined;
  className: string;
}) {
  const first = index === 0;
  const last = index === AUTO_ROUTING_TIERS.length - 1;
  const label = tierLabel(cell.category);
  return (
    <div
      role="img"
      aria-label={cell.covered ? `Covers ${label}` : `Does not cover ${label}`}
      className={cn('relative flex items-center justify-center', className)}
    >
      <span
        aria-hidden
        className={cn(
          'absolute top-1/2 h-0.5 -translate-y-1/2 bg-border',
          first ? 'left-1/2 right-0' : last ? 'left-0 right-1/2' : 'inset-x-0',
        )}
      />
      {previous?.joinsNext === true ? (
        <span aria-hidden className="absolute left-0 top-1/2 h-1 w-1/2 -translate-y-1/2 bg-primary-button-bg" />
      ) : null}
      {cell.joinsNext ? (
        <span aria-hidden className="absolute right-0 top-1/2 h-1 w-1/2 -translate-y-1/2 bg-primary-button-bg" />
      ) : null}
      <span
        aria-hidden
        className={cn(
          'relative rounded-full',
          !cell.covered && 'size-2 bg-text-secondary/30',
          cell.covered && cell.isEnd && 'size-4 border-4 border-primary-button-bg bg-primary-button-text',
          cell.covered && !cell.isEnd && 'size-2 bg-primary-button-bg',
        )}
      />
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
  const cells = tierCells(categories);
  return cells.map((cell, index) => (
    <TierCellView key={cell.category} cell={cell} index={index} previous={cells[index - 1]} className={className} />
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
