'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext } from 'react';
import { useOrganization } from '@/components/dashboard/organization-provider';
import { StatusBadge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Loaded } from '@/components/ui/states';
import { useQuery } from '@/hooks/use-query';
import { APPLICATION_TYPES } from './application-types';

const ApplicationContext = createContext(null);
const TRAIL = [{ href: '/dashboard/applications', label: 'Applications' }];
const PAGES = [
  { path: '', label: 'Overview' },
  { path: '/scopes', label: 'Scopes' },
  { path: '/roles', label: 'Roles', needs: 'application-roles:read' },
  { path: '/activity', label: 'Activity', needs: 'audit-logs:read' },
  { path: '/settings', label: 'Settings' },
];

/** The application that the page is about, as `{ application, setApplication }`. */
export const useApplication = () => useContext(ApplicationContext);

/** Around all pages of one application. Loads it once. */
export function ApplicationFrame({ applicationId, children }) {
  const { api, can } = useOrganization();
  const pathname = usePathname();
  const query = useQuery(`application ${applicationId}`, (signal) =>
    api.applications.get(applicationId, { signal }),
  );
  const application = query.data;
  if (!application) {
    return (
      <>
        <PageHeader title="Application" trail={TRAIL} />
        <Panel isFlush>
          <Loaded query={query} />
        </Panel>
      </>
    );
  }
  const base = `/dashboard/applications/${application.id}`;
  return (
    <ApplicationContext value={{ application, setApplication: query.setData }}>
      <PageHeader
        title={application.name}
        trail={TRAIL}
        badge={<StatusBadge status={application.status} />}
        description={APPLICATION_TYPES[application.applicationType].label}
      />
      <nav aria-label={`Pages of ${application.name}`} className="border-line mb-6 border-b">
        <ul className="flex gap-4 sm:gap-6 overflow-x-auto overflow-y-hidden">
          {PAGES.filter(({ needs }) => !needs || can(needs)).map(({ path, label }) => (
            <li key={path} className="shrink-0">
              <Link
                href={base + path}
                aria-current={pathname === base + path ? 'page' : undefined}
                className="text-ink-soft hover:text-ink aria-[current=page]:border-engrave-teal aria-[current=page]:text-ink -mb-px block border-b-2 border-transparent px-1 pt-1 pb-2.5 text-sm font-medium"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="space-y-6">{children}</div>
    </ApplicationContext>
  );
}
