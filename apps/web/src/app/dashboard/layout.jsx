import { Suspense } from 'react';
import { DashboardShell } from '@/components/dashboard/dashboard-shell';

export const metadata = { robots: { index: false, follow: false } };

export default function DashboardLayout({ children }) {
  return (
    // For the filters in addresses, which are known only in the browser.
    <Suspense>
      <DashboardShell>{children}</DashboardShell>
    </Suspense>
  );
}
