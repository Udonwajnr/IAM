'use client';

import { X } from 'lucide-react';
import { AlertDialog, Dialog as RadixDialog } from 'radix-ui';
import { useRef, useState } from 'react';
import { useAction } from '@/hooks/use-action';
import { Button, IconButton } from './button';
import { TextField } from './field';
import { Problem } from './problem';

const SCRIM = 'fixed inset-0 z-40 bg-scrim';
const BOX =
  'fixed z-50 bg-surface text-ink shadow-raised outline-none flex flex-col max-h-[calc(100dvh-2rem)] top-1/2 left-1/2 w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg';
const WIDTHS = { md: 'max-w-lg', lg: 'max-w-2xl' };
const PANEL =
  'fixed inset-y-0 right-0 z-50 flex w-full max-w-xl flex-col bg-surface text-ink shadow-raised outline-none';

/**
 * Gives the focus back to what opened the dialog. Radix does that only for its
 * own triggers, and these dialogs are opened by state.
 */
function useReturnFocus() {
  const opener = useRef(null);
  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
    },
    onCloseAutoFocus: (event) => {
      event.preventDefault();
      opener.current?.focus();
    },
  };
}

/** A window above the page. `isPanel` puts it at the right side, for details. */
export function Dialog({
  isOpen,
  onClose,
  title,
  description,
  width = 'md',
  isPanel = false,
  footer,
  children,
}) {
  const returnFocus = useReturnFocus();
  return (
    <RadixDialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={SCRIM} />
        <RadixDialog.Content
          {...returnFocus}
          className={isPanel ? PANEL : `${BOX} ${WIDTHS[width]}`}
          {...(!description && { 'aria-describedby': undefined })}
        >
          <div className="border-line flex items-start justify-between gap-4 border-b px-5 py-4">
            <div className="min-w-0">
              <RadixDialog.Title className="text-lg leading-snug font-semibold [font-stretch:108%] [overflow-wrap:anywhere]">
                {title}
              </RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="text-ink-soft mt-1 text-sm leading-relaxed">
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close asChild>
              <IconButton label="Close" icon={X} />
            </RadixDialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
          {footer && (
            <div className="border-line flex flex-wrap justify-end gap-2 border-t px-5 py-3.5">
              {footer}
            </div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/**
 * A dialog with a form.
 *
 * @param onSubmit Gets the values as `FormData`. When it resolves, the dialog closes.
 * @param children Fields, or a function that gets the last `problem`.
 * @param fields Names of the fields that show their own problem.
 */
export function FormDialog({ isOpen, onClose, ...props }) {
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={props.title}
      description={props.description}
      width={props.width}
    >
      <DialogForm onClose={onClose} {...props} />
    </Dialog>
  );
}

/** Its own component, so that every opening starts afresh. */
function DialogForm({ submitLabel, onSubmit, onClose, fields, children }) {
  const { run, isPending, problem } = useAction(onSubmit);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (await run(new FormData(event.currentTarget))) onClose();
      }}
      className="space-y-5"
    >
      <Problem problem={problem} fields={fields} />
      {typeof children === 'function' ? children(problem) : children}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" isPending={isPending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/**
 * Asks before something that cannot be taken back easily. The title names the
 * object, `children` the consequence, and the button repeats the verb.
 *
 * @param typeToConfirm Must be typed first. Only for what is broad and permanent.
 */
export function ConfirmDialog({ isOpen, onClose, title, ...props }) {
  const returnFocus = useReturnFocus();
  return (
    <AlertDialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={SCRIM} />
        <AlertDialog.Content {...returnFocus} className={`${BOX} max-w-md overflow-y-auto p-5`}>
          <AlertDialog.Title className="text-lg leading-snug font-semibold [font-stretch:108%] [overflow-wrap:anywhere]">
            {title}
          </AlertDialog.Title>
          <Confirmation onClose={onClose} {...props} />
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function Confirmation({
  confirmLabel,
  isDestructive = true,
  typeToConfirm,
  onConfirm,
  onClose,
  children,
}) {
  const { run, isPending, problem } = useAction(onConfirm);
  const [typed, setTyped] = useState('');
  const isBlocked = typeToConfirm !== undefined && typed.trim() !== typeToConfirm;
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!isBlocked && (await run())) onClose();
      }}
    >
      <AlertDialog.Description asChild>
        <div className="text-ink-soft mt-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
          {children}
        </div>
      </AlertDialog.Description>
      {typeToConfirm !== undefined && (
        <div className="mt-4">
          <TextField
            label={`Type ${typeToConfirm} to confirm`}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      )}
      <div className="mt-4">
        <Problem problem={problem} />
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <AlertDialog.Cancel asChild>
          <Button>Cancel</Button>
        </AlertDialog.Cancel>
        <Button
          type="submit"
          variant={isDestructive ? 'danger' : 'primary'}
          isPending={isPending || isBlocked}
        >
          {confirmLabel}
        </Button>
      </div>
    </form>
  );
}
