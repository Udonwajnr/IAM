import Link from 'next/link';
import { formatNumber } from '@/lib/format';
import { Skeleton } from './states';

/** One row of numbers that belong together, each leading to its records. */
export function StatRow({ stats }) {
  return (
    <dl className="border-line bg-surface grid grid-cols-2 overflow-hidden rounded-lg border lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
      {stats.map(({ label, value, note, href }) => (
        <div
          key={label}
          className="border-line -mt-px -ml-px border-t border-l px-5 py-4 [&:has(a:hover)]:bg-sunken"
        >
          <dt className="text-ink-soft text-sm">
            <Link href={href} className="underline-offset-4 hover:underline">
              {label}
            </Link>
          </dt>
          <dd className="mt-1">
            {value === undefined ? (
              <Skeleton className="my-1.5 h-6 w-12" />
            ) : (
              <span className="text-2xl font-semibold [font-stretch:108%]">
                {formatNumber(value)}
              </span>
            )}
            {note && <span className="text-ink-soft block text-[0.8125rem]">{note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
