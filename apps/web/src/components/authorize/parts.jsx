const PRIMARY = 'bg-ink text-paper hover:bg-ink-soft';
const SECONDARY = 'border border-ink-soft hover:border-ink hover:bg-white';

export const FIELD =
  'mt-2 block h-12 w-full rounded-sm border border-ink-soft bg-white px-3 text-base aria-invalid:border-engrave-rose';

/** Stays in place while pending, so that focus is not lost. */
export function Button({ isPrimary = false, isPending = false, onClick, ...props }) {
  return (
    <button
      type="button"
      {...props}
      aria-disabled={isPending}
      onClick={(event) => (isPending ? event.preventDefault() : onClick?.(event))}
      className={`min-h-12 rounded-sm px-6 font-semibold aria-disabled:opacity-60 ${isPrimary ? PRIMARY : SECONDARY}`}
    />
  );
}

export function LinkButton({ isPending = false, onClick, children }) {
  return (
    <button
      type="button"
      aria-disabled={isPending}
      onClick={(event) => (isPending ? event.preventDefault() : onClick(event))}
      className="min-h-6 font-medium underline underline-offset-4 aria-disabled:opacity-60"
    >
      {children}
    </button>
  );
}

/** Receives focus when the step changes. */
export function StepHeading({ headingRef, children, ...props }) {
  return (
    <h1
      ref={headingRef}
      tabIndex={-1}
      className="text-3xl leading-tight font-semibold tracking-tight text-balance [font-stretch:112%] [overflow-wrap:anywhere] focus:outline-none sm:text-4xl"
      {...props}
    >
      {children}
    </h1>
  );
}

export function Problem({ id, problem }) {
  return (
    <div role="alert" id={id}>
      {problem && (
        <p className="border-engrave-rose mt-6 border-l-4 bg-white px-4 py-3">
          {problem.message}
          <RequestId value={problem.requestId} />
        </p>
      )}
    </div>
  );
}

function RequestId({ value }) {
  if (!value) return null;
  return (
    <span className="text-ink-soft mt-1 block text-sm [overflow-wrap:anywhere]">
      Request ID: {value}
    </span>
  );
}

export function Notice({ headingRef, title, requestId, action, children }) {
  return (
    <>
      <StepHeading headingRef={headingRef}>{title}</StepHeading>
      <p className="text-ink-soft mt-4 text-lg leading-relaxed text-pretty">
        {children}
        <RequestId value={requestId} />
      </p>
      {action && (
        <div className="mt-8">
          <Button isPrimary onClick={action.onClick}>
            {action.label}
          </Button>
        </div>
      )}
    </>
  );
}
