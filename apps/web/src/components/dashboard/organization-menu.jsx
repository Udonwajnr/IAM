'use client';

import { ChevronsUpDown, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Menu, MenuChoice, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu';
import { NewOrganizationDialog } from './new-organization';
import { useOrganization } from './organization-provider';

/** Which organization everything on the page belongs to, and the way to another one. */
export function OrganizationMenu({ isCollapsed = false }) {
  const { organization, organizations, choose, add, loadMore } = useOrganization();
  const [isCreating, setIsCreating] = useState(false);
  const router = useRouter();

  /** The record on this page belongs to the organization that is left. */
  function goTo(id) {
    if (id === organization.id) return;
    router.push('/dashboard');
    choose(id);
  }

  return (
    <>
      <Menu
        align="start"
        trigger={
          <button
            type="button"
            aria-label={
              // With text on it, that text has to be in the name.
              isCollapsed ? `Switch organization, now ${organization.name}` : undefined
            }
            className={`border-line bg-surface hover:border-line-strong flex w-full items-center gap-2.5 rounded-md border text-left ${isCollapsed ? 'h-9 justify-center' : 'min-h-12 px-2.5 py-1.5'}`}
          >
            <span
              aria-hidden="true"
              className="bg-ink text-paper flex size-6 shrink-0 items-center justify-center rounded-sm text-xs font-semibold"
            >
              {organization.name.charAt(0).toUpperCase()}
            </span>
            {!isCollapsed && (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{organization.name}</span>
                  <span className="text-ink-soft block truncate text-[0.8125rem]">
                    {organization.slug}
                  </span>
                </span>
                <span className="sr-only">Switch organization</span>
                <ChevronsUpDown aria-hidden="true" className="text-ink-soft size-4 shrink-0" />
              </>
            )}
          </button>
        }
      >
        <MenuLabel>Your organizations</MenuLabel>
        <MenuChoice
          value={organization.id}
          onChange={goTo}
          options={organizations.map(({ id, name }) => ({ value: id, label: name }))}
        />
        {loadMore && (
          <MenuItem
            onSelect={(event) => {
              event.preventDefault();
              loadMore();
            }}
          >
            Show more
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem icon={Plus} onSelect={() => setIsCreating(true)}>
          Create an organization
        </MenuItem>
      </Menu>
      <NewOrganizationDialog
        isOpen={isCreating}
        onClose={() => setIsCreating(false)}
        onCreated={(created) => {
          router.push('/dashboard');
          add(created);
        }}
      />
    </>
  );
}
