'use client';

import { DropdownMenu } from 'radix-ui';

const ITEM =
  'flex w-full items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-left text-sm outline-none data-highlighted:bg-line/60 data-disabled:opacity-60';

/**
 * A menu that opens from a button.
 *
 * @param trigger One button element.
 */
export function Menu({ trigger, align = 'end', children }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="border-line bg-surface text-ink shadow-raised z-50 max-h-[min(28rem,var(--radix-dropdown-menu-content-available-height))] max-w-[calc(100vw-1rem)] min-w-52 overflow-y-auto rounded-lg border p-1"
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MenuItem({ icon: Icon, isDestructive = false, children, ...props }) {
  return (
    <DropdownMenu.Item
      {...props}
      className={`${ITEM} cursor-pointer ${isDestructive ? 'text-engrave-rose' : ''}`}
    >
      {/* With `asChild` it must be a single element. */}
      {props.asChild ? (
        children
      ) : (
        <>
          {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
          {children}
        </>
      )}
    </DropdownMenu.Item>
  );
}

export function MenuChoice({ value, onChange, options }) {
  return (
    <DropdownMenu.RadioGroup value={value} onValueChange={onChange}>
      {options.map((option) => (
        <DropdownMenu.RadioItem
          key={option.value}
          value={option.value}
          className={`${ITEM} cursor-pointer pl-7 data-[state=checked]:font-semibold`}
        >
          <DropdownMenu.ItemIndicator className="bg-engrave-teal absolute left-3.5 size-2 rounded-full" />
          {option.label}
        </DropdownMenu.RadioItem>
      ))}
    </DropdownMenu.RadioGroup>
  );
}

export const MenuLabel = ({ children }) => (
  <DropdownMenu.Label className="text-ink-soft px-2.5 py-1.5 text-[0.8125rem]">
    {children}
  </DropdownMenu.Label>
);

export const MenuSeparator = () => <DropdownMenu.Separator className="bg-line my-1 h-px" />;
