'use client';

import { CircleCheck, X } from 'lucide-react';
import { Toast } from 'radix-ui';
import { createContext, useCallback, useContext, useState } from 'react';
import { IconButton } from './button';

const ToastContext = createContext(() => {});

/** Returns a function that confirms something: `toast('Member removed')`. Never for secrets. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const show = useCallback(
    (message) => setToasts((all) => [...all.slice(-2), { id: crypto.randomUUID(), message }]),
    [],
  );
  const dismiss = (id) => setToasts((all) => all.filter((toast) => toast.id !== id));

  return (
    <ToastContext value={show}>
      <Toast.Provider duration={5000} swipeDirection="right">
        {children}
        {toasts.map(({ id, message }) => (
          <Toast.Root
            key={id}
            onOpenChange={(open) => !open && dismiss(id)}
            className="border-line bg-surface text-ink shadow-raised flex items-center gap-3 rounded-lg border py-2 pr-2 pl-3.5 text-sm"
          >
            <CircleCheck aria-hidden="true" className="text-engrave-teal size-4 shrink-0" />
            <Toast.Title className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
              {message}
            </Toast.Title>
            <Toast.Close asChild>
              <IconButton label="Dismiss" icon={X} />
            </Toast.Close>
          </Toast.Root>
        ))}
        <Toast.Viewport className="fixed right-4 bottom-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2 outline-none" />
      </Toast.Provider>
    </ToastContext>
  );
}
