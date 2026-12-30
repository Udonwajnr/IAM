'use client';

import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Dialog as RadixDialog } from 'radix-ui';
import { useId, useState } from 'react';
import { visibleItems } from './navigation-items';
import { useOrganization } from './organization-provider';

const matches = (text, words) => words.every((word) => text.toLowerCase().includes(word));

/** Everything that can be reached by typing: pages, actions, searches, organizations. */
function findCommands({ can, organization, organizations, choose, text }) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const term = text.trim();
  const query = new URLSearchParams({ search: term });
  const pages = visibleItems(can)
    .flatMap(({ label: group, items }) => items.map((item) => ({ ...item, note: group })))
    .concat(
      { href: '/dashboard/account', label: 'Account and security' },
      ...(can('applications:create')
        ? [{ href: '/dashboard/applications/new', label: 'Create an application' }]
        : []),
    )
    .filter(({ label, note = '' }) => matches(`${note} ${label}`, words));
  const searches = term
    ? [
        ['end-users:read', '/dashboard/users', 'Search end users for'],
        ['members:read', '/dashboard/members', 'Search members for'],
        ['audit-logs:read', '/dashboard/audit-logs', 'Search the audit log for'],
      ]
        .filter(([needs]) => can(needs))
        .map(([, href, label]) => ({ href: `${href}?${query}`, label: `${label} “${term}”` }))
    : [];
  const switches = organizations
    .filter(({ id, name }) => id !== organization.id && words.length > 0 && matches(name, words))
    .slice(0, 5)
    .map(({ id, name }) => ({
      href: '/dashboard',
      label: `Switch to ${name}`,
      before: () => choose(id),
    }));
  return [...pages, ...switches, ...searches];
}

export function CommandMenu({ isOpen, onClose }) {
  return (
    <RadixDialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="bg-scrim fixed inset-0 z-40" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className="bg-surface text-ink shadow-raised fixed top-[12vh] left-1/2 z-50 w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-lg outline-none"
        >
          <RadixDialog.Title className="sr-only">Search and go to</RadixDialog.Title>
          <CommandList onClose={onClose} />
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

function CommandList({ onClose }) {
  const router = useRouter();
  const context = useOrganization();
  const id = useId();
  const [text, setText] = useState('');
  const [selected, setSelected] = useState(0);
  const commands = findCommands({ ...context, text });

  function go(command) {
    onClose();
    router.push(command.href);
    command.before?.();
  }
  function onKeyDown(event) {
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move && commands.length > 0) {
      event.preventDefault();
      const next = (selected + move + commands.length) % commands.length;
      setSelected(next);
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && commands[selected]) {
      event.preventDefault();
      go(commands[selected]);
    }
  }

  return (
    <>
      <div className="border-line flex items-center gap-3 border-b px-4">
        <Search aria-hidden="true" className="text-ink-soft size-4 shrink-0" />
        <input
          role="combobox"
          aria-label="Search and go to"
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={commands[selected] ? `${id}-${selected}` : undefined}
          autoComplete="off"
          placeholder="A page, a person, an organization"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
          className="placeholder:text-ink-soft h-12 w-full bg-transparent text-[0.9375rem] outline-none"
        />
      </div>
      <ul
        id={id}
        role="listbox"
        aria-label="Results"
        className="max-h-[50vh] overflow-y-auto p-1.5"
      >
        {commands.map((command, index) => (
          <li
            key={command.label}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === selected}
            onPointerMove={() => setSelected(index)}
            onClick={() => go(command)}
            className="aria-selected:bg-line/60 flex cursor-pointer items-center justify-between gap-4 rounded-md px-3 py-2 text-sm"
          >
            <span className="min-w-0 truncate">{command.label}</span>
            {command.note && <span className="text-ink-soft text-[0.8125rem]">{command.note}</span>}
          </li>
        ))}
      </ul>
      {commands.length === 0 && (
        <p role="status" className="text-ink-soft px-4 pb-5 text-sm">
          Nothing matches.
        </p>
      )}
    </>
  );
}
