/** A titled part of a page. `isFlush` lets a table reach its edges. */
export function Panel({ title, description, actions, isFlush = false, children }) {
  return (
    <section className="border-line bg-surface overflow-hidden rounded-lg border">
      {title && (
        <div className="border-line flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-semibold [font-stretch:106%]">{title}</h2>
            {description && (
              <p className="text-ink-soft mt-0.5 max-w-prose text-sm leading-relaxed">
                {description}
              </p>
            )}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2 [&_select]:w-auto">{actions}</div>
          )}
        </div>
      )}
      {isFlush ? children : <div className="px-5 py-5">{children}</div>}
    </section>
  );
}

/** Names and values. Leaves out nothing: a missing value is shown as such. */
export function DetailList({ items }) {
  return (
    <dl className="divide-line -my-3 divide-y">
      {items.map(({ label, value }) => (
        <div key={label} className="grid gap-x-6 gap-y-1 py-3 text-sm sm:grid-cols-[11rem_1fr]">
          <dt className="text-ink-soft">{label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">
            {value ?? <span className="text-ink-soft">Not set</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
