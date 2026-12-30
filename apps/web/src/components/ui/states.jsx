import { Button } from './button';

const TITLES = {
  FORBIDDEN: 'You do not have access to this',
  NOT_FOUND: 'This does not exist',
  VALIDATION_FAILED: 'This address is not valid',
  RATE_LIMITED: 'Too many requests',
};
const HELP = {
  FORBIDDEN: 'Your roles in this organization do not include it. An owner can change them.',
  NOT_FOUND: 'It may have been removed, or it belongs to another organization.',
  VALIDATION_FAILED: 'Part of it may be missing. Open the page from the navigation instead.',
  RATE_LIMITED: 'Wait a moment, then try again.',
};

export function ErrorState({ error, onRetry }) {
  return (
    <div role="alert" className="px-5 py-10 text-sm">
      <p className="text-base font-semibold">{TITLES[error.code] ?? 'This could not be loaded'}</p>
      <p className="text-ink-soft mt-1 max-w-prose leading-relaxed">
        {HELP[error.code] ?? error.message}
      </p>
      {!HELP[error.code] && error.requestId && (
        <p className="text-ink-soft mt-1">Request ID: {error.requestId}</p>
      )}
      {error.code !== 'FORBIDDEN' && error.code !== 'NOT_FOUND' && (
        <div className="mt-4">
          <Button onClick={onRetry}>Try again</Button>
        </div>
      )}
    </div>
  );
}

/** Says what belongs here, and offers what creates it. */
export function EmptyState({ title, action, children }) {
  return (
    <div className="px-5 py-10 text-sm">
      <p className="text-base font-semibold">{title}</p>
      {children && <p className="text-ink-soft mt-1 max-w-prose leading-relaxed">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const Skeleton = ({ className = 'h-4 w-40' }) => (
  <span
    aria-hidden="true"
    className={`bg-line block animate-pulse rounded-sm motion-reduce:animate-none ${className}`}
  />
);

export function LoadingBlock({ label = 'Loading', lines = 4 }) {
  return (
    <div role="status" className="space-y-4 px-5 py-6">
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} className={index % 2 ? 'h-4 w-1/3' : 'h-4 w-2/3'} />
      ))}
    </div>
  );
}

/** Shows what a query returned, or why there is nothing yet. */
export function Loaded({ query, lines, children }) {
  if (query.data !== undefined) return children(query.data);
  if (query.error) return <ErrorState error={query.error} onRetry={query.reload} />;
  return <LoadingBlock lines={lines} />;
}
