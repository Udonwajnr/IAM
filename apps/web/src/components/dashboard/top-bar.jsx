'use client';

import { Bell, BookOpen, CircleUserRound, LogOut, Menu as MenuIcon, Search } from 'lucide-react';
import Link from 'next/link';
import { Dialog as RadixDialog } from 'radix-ui';
import { useState } from 'react';
import { IconButton } from '@/components/ui/button';
import { Menu, MenuChoice, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu';
import { useToast } from '@/components/ui/toast';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatRelative, nameOf } from '@/lib/format';
import { useAuth } from './auth-provider';
import { useOrganization } from './organization-provider';
import { SidebarContent } from './sidebar';
import { useTheme } from './theme';

const ALERTS_REFRESH_SECONDS = 60;
const THEMES = [
  { value: 'system', label: 'Like this device' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function TopBar({ onSearch }) {
  const { organization, can } = useOrganization();
  return (
    <div className="border-line bg-paper sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-4 lg:px-8">
      <MobileNavigation />
      <span className="min-w-0 truncate text-sm font-semibold lg:hidden">{organization.name}</span>
      <button
        type="button"
        onClick={onSearch}
        className="border-line-strong text-ink-soft bg-surface hover:border-ink ml-auto flex h-8 items-center gap-2 rounded-md border px-2.5 text-sm lg:mr-auto lg:ml-0 lg:w-72"
      >
        <Search aria-hidden="true" className="size-4" />
        <span className="max-lg:sr-only">Search and go to</span>
        <kbd className="ml-auto font-sans text-[0.8125rem] max-lg:hidden">Ctrl K</kbd>
      </button>
      <Link
        href="/dashboard/developers/docs"
        className="text-ink-soft hover:text-ink flex h-8 items-center gap-1.5 rounded-md px-2 text-sm max-sm:hidden"
      >
        <BookOpen aria-hidden="true" className="size-4" />
        Documentation
      </Link>
      {can('security-alerts:read') && <AlertsMenu />}
      <AccountMenu />
    </div>
  );
}

function MobileNavigation() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="lg:hidden">
      <RadixDialog.Root open={isOpen} onOpenChange={setIsOpen}>
        <RadixDialog.Trigger asChild>
          <IconButton label="Open the navigation" icon={MenuIcon} />
        </RadixDialog.Trigger>
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="bg-scrim fixed inset-0 z-40" />
          <RadixDialog.Content
            aria-describedby={undefined}
            className="bg-paper text-ink shadow-raised fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col outline-none"
          >
            <RadixDialog.Title className="px-5.5 py-4 font-bold [font-stretch:118%]">
              IdentityHub
            </RadixDialog.Title>
            <SidebarContent onNavigate={() => setIsOpen(false)} />
          </RadixDialog.Content>
        </RadixDialog.Portal>
      </RadixDialog.Root>
    </div>
  );
}

/** Alerts that nobody has looked at yet. */
function AlertsMenu() {
  const { api, organization } = useOrganization();
  const { data } = useQuery(
    `open-alerts ${organization.id}`,
    (signal) => api.alerts.list({ status: 'OPEN', limit: 5 }, { signal }),
    { refreshSeconds: ALERTS_REFRESH_SECONDS },
  );
  const alerts = data?.data ?? [];
  const count = data?.nextCursor ? '5+' : alerts.length;
  return (
    <Menu
      trigger={
        <button
          type="button"
          aria-label={alerts.length > 0 ? `Security alerts: ${count} open` : 'Security alerts'}
          className="text-ink-soft hover:text-ink hover:bg-line/50 relative inline-flex size-8 items-center justify-center rounded-md"
        >
          <Bell aria-hidden="true" className="size-4" />
          {alerts.length > 0 && (
            <span className="bg-engrave-rose text-surface absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-center text-[0.6875rem] leading-4 font-semibold">
              {count}
            </span>
          )}
        </button>
      }
    >
      <MenuLabel>
        {alerts.length > 0 ? 'Open security alerts' : 'No open security alerts'}
      </MenuLabel>
      {alerts.map(({ id, title, lastEventAt }) => (
        <MenuItem key={id} asChild>
          <Link href="/dashboard/security/alerts?status=OPEN" className="max-w-80">
            <span>
              <span className="block font-medium">{title}</span>
              <span className="text-ink-soft block text-[0.8125rem]">
                {formatRelative(lastEventAt)}
              </span>
            </span>
          </Link>
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem asChild>
        <Link href="/dashboard/security/alerts">All alerts</Link>
      </MenuItem>
    </Menu>
  );
}

function AccountMenu() {
  const { user, signOut } = useAuth();
  const { choice, choose } = useTheme();
  const toast = useToast();
  const { run } = useAction(async () => {
    try {
      await signOut();
    } catch (err) {
      toast(`You are still signed in. ${err.message}`);
      throw err;
    }
  });
  return (
    <Menu
      trigger={
        <button
          type="button"
          aria-label="Your account"
          className="bg-ink text-paper hover:bg-ink-soft inline-flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
        >
          {nameOf(user).charAt(0).toUpperCase()}
        </button>
      }
    >
      <div className="px-2.5 py-1.5 text-sm">
        <p className="truncate font-semibold">{nameOf(user)}</p>
        {user.name && <p className="text-ink-soft truncate text-[0.8125rem]">{user.email}</p>}
      </div>
      <MenuSeparator />
      <MenuItem asChild>
        <Link href="/dashboard/account">
          <CircleUserRound aria-hidden="true" className="size-4" />
          Account and security
        </Link>
      </MenuItem>
      <MenuSeparator />
      <MenuLabel>Appearance</MenuLabel>
      <MenuChoice value={choice} onChange={choose} options={THEMES} />
      <MenuSeparator />
      <MenuItem icon={LogOut} onSelect={() => run()}>
        Sign out
      </MenuItem>
    </Menu>
  );
}
