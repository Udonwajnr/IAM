import { useSyncExternalStore } from 'react';

/** Stands in for `next/navigation`: `jest.mock('next/navigation', () => jest.requireActual('./support/navigation'))`. */
const listeners = new Set();
let current = new URL('https://dashboard.test/dashboard');

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const useUrl = () => useSyncExternalStore(subscribe, () => current);

export function goTo(path) {
  current = new URL(path, current);
  window.history.replaceState(null, '', current.pathname + current.search);
  listeners.forEach((listener) => listener());
}
export const currentPath = () => current.pathname + current.search;

const router = { push: goTo, replace: goTo };
export const useRouter = () => router;
export const usePathname = () => useUrl().pathname;
export const useSearchParams = () => useUrl().searchParams;
