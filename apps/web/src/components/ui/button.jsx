import Link from 'next/link';

const VARIANTS = {
  primary: 'bg-ink text-paper hover:bg-ink-soft',
  secondary: 'border border-line-strong bg-surface text-ink hover:bg-sunken hover:border-ink',
  danger: 'bg-engrave-rose text-surface hover:opacity-90',
  quiet: 'text-ink hover:bg-line/50',
};
const SIZES = {
  md: 'min-h-9 px-3.5 text-sm',
  sm: 'min-h-8 px-2.5 text-[0.8125rem]',
};
const BASE =
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap aria-disabled:cursor-default aria-disabled:opacity-60';

/**
 * A button, or a link that looks like one when it has an `href`. It stays in
 * place while pending, so that focus is not lost.
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  href,
  isPending = false,
  onClick,
  children,
  ...props
}) {
  const className = `${BASE} ${VARIANTS[variant]} ${SIZES[size]}`;
  const content = (
    <>
      {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
      {children}
    </>
  );
  if (href) {
    return (
      <Link href={href} className={className} {...props}>
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      {...props}
      aria-disabled={isPending || undefined}
      onClick={(event) => (isPending ? event.preventDefault() : onClick?.(event))}
      className={className}
    >
      {content}
    </button>
  );
}

/** Only an icon, so it needs a name. */
export function IconButton({ label, icon: Icon, ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className="text-ink-soft hover:text-ink hover:bg-line/50 inline-flex size-8 shrink-0 items-center justify-center rounded-md"
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  );
}

const LINK = 'font-medium underline decoration-line-strong underline-offset-4 hover:decoration-ink';

export function TextLink({ href, children, ...props }) {
  const isExternal = /^https?:/.test(href);
  return isExternal ? (
    <a href={href} target="_blank" rel="noreferrer" className={LINK} {...props}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  ) : (
    <Link href={href} className={LINK} {...props}>
      {children}
    </Link>
  );
}
