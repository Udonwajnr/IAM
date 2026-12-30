'use client';

import { Tooltip as RadixTooltip } from 'radix-ui';

/** A short explanation. Never the only place for something people need. */
export function Tooltip({ content, side = 'top', children }) {
  return (
    <RadixTooltip.Provider delayDuration={300}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            side={side}
            sideOffset={6}
            collisionPadding={8}
            className="bg-ink text-paper z-50 max-w-72 rounded-md px-2.5 py-1.5 text-[0.8125rem] leading-snug"
          >
            {content}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
