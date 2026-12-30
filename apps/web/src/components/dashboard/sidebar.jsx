'use client';

import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { IconButton } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { isActiveItem, visibleItems } from './navigation-items';
import { useOrganization } from './organization-provider';
import { OrganizationMenu } from './organization-menu';

const ITEM =
  'relative flex items-center rounded-md text-sm text-ink-soft hover:bg-line/50 hover:text-ink aria-[current=page]:bg-surface aria-[current=page]:font-semibold aria-[current=page]:text-ink';

function NavigationLink({ item: { href, label, icon: Icon }, isCollapsed, onNavigate }) {
  const pathname = usePathname();
  const link = (
    <Link
      href={href}
      aria-current={isActiveItem(href, pathname) ? 'page' : undefined}
      aria-label={isCollapsed ? label : undefined}
      onClick={onNavigate}
      className={`${ITEM} ${isCollapsed ? 'size-9 justify-center' : 'min-h-8 gap-2.5 px-2.5 py-1'}`}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {!isCollapsed && label}
    </Link>
  );
  return isCollapsed ? (
    <Tooltip side="right" content={label}>
      {link}
    </Tooltip>
  ) : (
    link
  );
}

/** Also the content of the menu on small screens, where it is never collapsed. */
export function SidebarContent({ isCollapsed = false, onNavigate }) {
  const { can } = useOrganization();
  return (
    <>
      <div className={isCollapsed ? 'px-2.5' : 'px-3'}>
        <OrganizationMenu isCollapsed={isCollapsed} />
      </div>
      <nav
        aria-label="Main"
        className={`mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto pb-6 ${isCollapsed ? 'px-2.5' : 'px-3'}`}
      >
        {visibleItems(can).map(({ label, items }) => (
          <div key={label ?? 'main'}>
            {label && !isCollapsed && (
              <h2 className="text-ink-soft mb-1 px-2.5 text-[0.8125rem]">{label}</h2>
            )}
            {label && isCollapsed && <hr className="border-line mb-3" />}
            <ul className="space-y-0.5">
              {items.map((item) => (
                <li key={item.href}>
                  <NavigationLink item={item} {...{ isCollapsed, onNavigate }} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}

export function Sidebar({ isCollapsed, onToggle }) {
  return (
    <aside
      className={`border-line sticky top-0 hidden h-dvh shrink-0 flex-col border-r lg:flex ${isCollapsed ? 'w-14' : 'w-60'}`}
    >
      <div
        className={`flex h-14 shrink-0 items-center ${isCollapsed ? 'justify-center' : 'justify-between pr-3 pl-5.5'}`}
      >
        {!isCollapsed && (
          <Link href="/dashboard" className="font-bold [font-stretch:118%]">
            IdentityHub
          </Link>
        )}
        <IconButton
          label={isCollapsed ? 'Expand the navigation' : 'Collapse the navigation'}
          aria-expanded={!isCollapsed}
          icon={isCollapsed ? PanelLeftOpen : PanelLeftClose}
          onClick={onToggle}
        />
      </div>
      <SidebarContent isCollapsed={isCollapsed} />
    </aside>
  );
}
