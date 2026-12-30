import { fireEvent, render, screen } from '@testing-library/react';
import { DashboardShell } from '@/components/dashboard/dashboard-shell';
import { goTo } from './navigation';

/** Opens a page of the dashboard with everything around it. */
export function openDashboard(path, content = <h1>Page</h1>) {
  goTo(path);
  return render(<DashboardShell>{content}</DashboardShell>);
}

/** Menus open on the press of a key, which also works without a pointer. */
export async function openMenu(name) {
  const [trigger] = await screen.findAllByRole('button', { name });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
}
export const type = (field, value) => fireEvent.change(field, { target: { value } });
export const press = async (name, options) =>
  fireEvent.click(await screen.findByRole('button', { name, ...options }));
