const TONES = {
  neutral: { box: 'bg-line/60 text-ink', dot: 'bg-ink-soft' },
  positive: { box: 'bg-teal-wash text-ink', dot: 'bg-engrave-teal' },
  warning: { box: 'bg-amber-wash text-ink', dot: 'bg-amber' },
  negative: { box: 'bg-rose-wash text-ink', dot: 'bg-engrave-rose' },
};

/** A state, always as text. `hasDot` is for states, not for kinds of things. */
export function Badge({ tone = 'neutral', hasDot = false, children }) {
  const { box, dot } = TONES[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-[0.8125rem] leading-tight font-medium whitespace-nowrap ${box}`}
    >
      {hasDot && <span aria-hidden="true" className={`size-1.5 rounded-full ${dot}`} />}
      {children}
    </span>
  );
}

/** Every state that the API returns, in the words of the interface. */
const STATUSES = {
  ACTIVE: ['Active', 'positive'],
  VERIFIED: ['Verified', 'positive'],
  ACCEPTED: ['Accepted', 'positive'],
  PASSED: ['Passed', 'positive'],
  SUCCESS: ['Success', 'positive'],
  RESOLVED: ['Resolved', 'positive'],
  PENDING: ['Pending', 'warning'],
  INVITED: ['Invited', 'warning'],
  DRAFT: ['Draft', 'neutral'],
  UNKNOWN: ['Unknown', 'warning'],
  ACKNOWLEDGED: ['Acknowledged', 'warning'],
  DENIED: ['Denied', 'warning'],
  WARNING: ['Warning', 'warning'],
  SUSPENDED: ['Suspended', 'negative'],
  FAILED: ['Failed', 'negative'],
  FAILURE: ['Failure', 'negative'],
  OPEN: ['Open', 'negative'],
  CRITICAL: ['Critical', 'negative'],
  DISABLED: ['Disabled', 'neutral'],
  REVOKED: ['Revoked', 'neutral'],
  EXPIRED: ['Expired', 'neutral'],
  INFO: ['Info', 'neutral'],
  NOTICE: ['Notice', 'neutral'],
};

export function StatusBadge({ status }) {
  const [label, tone] = STATUSES[status];
  return (
    <Badge tone={tone} hasDot>
      {label}
    </Badge>
  );
}
