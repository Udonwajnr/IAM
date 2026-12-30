'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IconButton } from './button';

export function CopyButton({ value, label }) {
  const [state, setState] = useState('idle');

  useEffect(() => {
    if (state === 'idle') return undefined;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <>
      <IconButton label={`Copy ${label}`} icon={state === 'copied' ? Check : Copy} onClick={copy} />
      <span role="status" className="sr-only">
        {state === 'copied' && `Copied ${label}`}
        {state === 'failed' && 'Copying did not work. Select the text and copy it yourself.'}
      </span>
    </>
  );
}

/** An identifier or address, in full and easy to copy. */
export function CopyValue({ value, label }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <code className="min-w-0 font-mono text-[0.8125rem] [overflow-wrap:anywhere] select-all">
        {value}
      </code>
      <CopyButton value={value} label={label} />
    </span>
  );
}

export function CodeBlock({ code, label }) {
  return (
    <div className="border-line bg-sunken relative rounded-md border">
      <pre
        tabIndex={0}
        aria-label={label}
        className="overflow-x-auto p-4 pr-12 font-mono text-[0.8125rem] leading-relaxed"
      >
        <code>{code}</code>
      </pre>
      <div className="bg-sunken absolute top-2 right-2 rounded-md">
        <CopyButton value={code} label={label} />
      </div>
    </div>
  );
}
