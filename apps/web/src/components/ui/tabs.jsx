'use client';

import { Tabs as RadixTabs } from 'radix-ui';

const TAB =
  '-mb-px shrink-0 border-b-2 border-transparent px-1 pt-1 pb-2.5 text-sm font-medium whitespace-nowrap text-ink-soft hover:text-ink data-[state=active]:border-engrave-teal data-[state=active]:text-ink';

/** Parts of one page. Only the open one loads its data. */
export function Tabs({ label, value, onChange, tabs }) {
  return (
    <RadixTabs.Root value={value} onValueChange={onChange}>
      <RadixTabs.List
        aria-label={label}
        className="border-line mb-6 flex gap-4 sm:gap-6 overflow-x-auto overflow-y-hidden border-b"
      >
        {tabs.map((tab) => (
          <RadixTabs.Trigger key={tab.value} value={tab.value} className={TAB}>
            {tab.label}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {tabs.map((tab) => (
        <RadixTabs.Content key={tab.value} value={tab.value} className="space-y-6">
          {tab.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}
