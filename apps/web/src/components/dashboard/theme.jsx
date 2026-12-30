'use client';

import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from 'react';

const STORAGE_KEY = 'identityhub.theme';
const DARK = '(prefers-color-scheme: dark)';
const ThemeContext = createContext(null);

export const useTheme = () => useContext(ThemeContext);

function subscribe(onChange) {
  const query = window.matchMedia(DARK);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** Light, dark, or like the device. Only while the dashboard is open. */
export function ThemeProvider({ children }) {
  const [choice, setChoice] = useState(() =>
    typeof window === 'undefined' ? 'system' : (localStorage.getItem(STORAGE_KEY) ?? 'system'),
  );
  const isDeviceDark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(DARK).matches,
    () => false,
  );
  const isDark = choice === 'dark' || (choice === 'system' && isDeviceDark);

  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.theme = isDark ? 'dark' : 'light';
    return () => {
      delete dataset.theme;
    };
  }, [isDark]);

  function choose(next) {
    localStorage.setItem(STORAGE_KEY, next);
    setChoice(next);
  }
  return <ThemeContext value={{ choice, choose }}>{children}</ThemeContext>;
}
