import Link from 'next/link';

/**
 * @param trail The pages above this one, as `{ href, label }`.
 */
export function PageHeader({ title, description, trail = [], badge, actions }) {
  return (
    <header className="mb-6">
      {trail.length > 0 && (
        <nav aria-label="Breadcrumb" className="mb-2">
          <ol className="text-ink-soft flex flex-wrap items-center gap-x-2 text-sm">
            {trail.map(({ href, label }) => (
              <li key={href} className="flex items-center gap-2">
                <Link
                  href={href}
                  className="hover:text-ink [overflow-wrap:anywhere] underline-offset-4 hover:underline"
                >
                  {label}
                </Link>
                <span aria-hidden="true">/</span>
              </li>
            ))}
            <li aria-current="page" className="text-ink [overflow-wrap:anywhere]">
              {title}
            </li>
          </ol>
        </nav>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl leading-tight font-semibold [font-stretch:112%] [overflow-wrap:anywhere]">
              {title}
            </h1>
            {badge}
          </div>
          {description && (
            <p className="text-ink-soft mt-1.5 max-w-[68ch] text-[0.9375rem] leading-relaxed">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </header>
  );
}
