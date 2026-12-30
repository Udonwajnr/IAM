'use client';

import { useEffect, useState } from 'react';
import { ToastProvider } from '@/components/ui/toast';
import { AuthProvider } from './auth-provider';
import { CommandMenu } from './command-menu';
import { OrganizationProvider } from './organization-provider';
import { Sidebar } from './sidebar';
import { ThemeProvider } from './theme';
import { TopBar } from './top-bar';

const COLLAPSED_KEY = 'identityhub.navigation-collapsed';

export function DashboardShell({ children }) {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <OrganizationProvider>
            <Frame>{children}</Frame>
          </OrganizationProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

/** Rendered only after signing in, so never on the server. */
function Frame({ children }) {
  const [isCollapsed, setIsCollapsed] = useState(
    () => localStorage.getItem(COLLAPSED_KEY) === 'true',
  );
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    function onKeyDown(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsSearching(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function toggle() {
    localStorage.setItem(COLLAPSED_KEY, String(!isCollapsed));
    setIsCollapsed(!isCollapsed);
  }

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="bg-ink text-paper sr-only z-50 rounded-md px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to the content
      </a>
      <Sidebar isCollapsed={isCollapsed} onToggle={toggle} />
      <div className="min-w-0 flex-1">
        <TopBar onSearch={() => setIsSearching(true)} />
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto max-w-6xl px-4 py-6 outline-none lg:px-8 lg:py-8"
        >
          {children}
        </main>
      </div>
      <CommandMenu isOpen={isSearching} onClose={() => setIsSearching(false)} />
    </div>
  );
}
