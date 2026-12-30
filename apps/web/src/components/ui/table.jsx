import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './button';
import { ErrorState, Skeleton } from './states';

/** Columns that narrow screens leave out. The details have everything. */
const HIDDEN = {
  sm: 'max-sm:hidden',
  md: 'max-md:hidden',
  lg: 'max-lg:hidden',
  xl: 'max-xl:hidden',
};
const CELL = 'px-3 py-3 align-middle first:pl-5 last:pr-5 sm:px-5';

/**
 * The records of a query from `usePagedQuery`, with every state it can be in.
 *
 * @param caption Names the table for screen readers.
 * @param columns As `{ header, cell(row), from, isNumber }`. `from` is the
 *   narrowest screen that shows it. A `header` that is only for screen readers
 *   has `isHeaderHidden`.
 * @param empty What to show when there are no records.
 */
export function DataTable({ query, columns, caption, empty, rowKey = (row) => row.id }) {
  const { rows, error, isLoading, isStale } = query;
  if (error && !rows) return <ErrorState error={error} onRetry={query.reload} />;
  if (rows?.length === 0 && query.page === 1) return empty;
  return (
    <>
      <div className="overflow-x-auto">
        <table
          aria-busy={isLoading || isStale}
          className={`w-full text-left text-sm ${isStale ? 'opacity-60' : ''}`}
        >
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-line text-ink-soft border-b">
              {columns.map(({ header, from, isHeaderHidden }) => (
                <th
                  key={header}
                  scope="col"
                  className={`px-3 py-2.5 font-medium first:pl-5 last:pr-5 sm:px-5 whitespace-nowrap ${HIDDEN[from] ?? ''}`}
                >
                  {isHeaderHidden ? <span className="sr-only">{header}</span> : header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-line divide-y">
            {isLoading
              ? Array.from({ length: 5 }, (_, index) => (
                  <tr key={index}>
                    {columns.map(({ header, from }) => (
                      <td key={header} className={`${CELL} ${HIDDEN[from] ?? ''}`}>
                        <Skeleton className="h-4 w-24" />
                      </td>
                    ))}
                  </tr>
                ))
              : rows.map((row) => (
                  <tr key={rowKey(row)}>
                    {columns.map(({ header, cell, from }) => (
                      <td key={header} className={`${CELL} ${HIDDEN[from] ?? ''}`}>
                        {cell(row)}
                      </td>
                    ))}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
      {isLoading && (
        <p role="status" className="sr-only">
          Loading
        </p>
      )}
      <Pagination query={query} label={caption} />
    </>
  );
}

function Pagination({ query: { page, goPrevious, goNext }, label }) {
  if (!goPrevious && !goNext) return null;
  return (
    <nav
      aria-label={`Pages of ${label}`}
      className="border-line flex items-center justify-between gap-4 border-t px-5 py-3 text-sm"
    >
      <span role="status" className="text-ink-soft">
        Page {page}
      </span>
      <span className="flex gap-2">
        <Button size="sm" icon={ChevronLeft} isPending={!goPrevious} onClick={goPrevious}>
          Previous
        </Button>
        <Button size="sm" icon={ChevronRight} isPending={!goNext} onClick={goNext}>
          Next
        </Button>
      </span>
    </nav>
  );
}

/** The main cell of a row: what it is, and one more fact. */
export function MainCell({ title, children }) {
  return (
    <div className="min-w-32 sm:min-w-40">
      <div className="font-medium [overflow-wrap:anywhere]">{title}</div>
      {children && (
        <div className="text-ink-soft mt-0.5 text-[0.8125rem] [overflow-wrap:anywhere]">
          {children}
        </div>
      )}
    </div>
  );
}
