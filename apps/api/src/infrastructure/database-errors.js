/** Whether a write failed because of one specific unique constraint or index. */
export function isUniqueViolation(err, constraint) {
  return (
    err?.code === 'P2002' && err.meta?.driverAdapterError?.cause?.constraint?.index === constraint
  );
}
