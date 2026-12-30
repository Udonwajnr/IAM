'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/** Filters that are kept in the address, so that they survive a reload and can be linked. */
export function useFilters(names) {
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const filters = Object.fromEntries(names.map((name) => [name, parameters.get(name) ?? '']));

  function setFilters(changes) {
    const next = new URLSearchParams(parameters);
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }
  return [filters, setFilters];
}
