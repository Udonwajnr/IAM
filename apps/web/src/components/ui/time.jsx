import { formatExact, formatRelative, formatWithZone } from '@/lib/format';
import { Tooltip } from './tooltip';

/** A moment, relative by default, with the exact time and zone in reach. */
export function Time({ value, isExact = false, fallback = 'Never' }) {
  if (!value) return <span className="text-ink-soft">{fallback}</span>;
  const full = formatWithZone(value);
  return (
    <Tooltip content={isExact ? `${formatRelative(value)} (${full})` : full}>
      <time
        dateTime={value}
        tabIndex={0}
        className={`tabular-nums ${isExact ? 'sm:whitespace-nowrap' : 'whitespace-nowrap'}`}
      >
        {isExact ? formatExact(value) : formatRelative(value)}
      </time>
    </Tooltip>
  );
}
