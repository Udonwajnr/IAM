'use client';

import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const DELAY_MS = 300;

/** Reports what was typed after a short pause, or at once with Enter. */
export function SearchField({ label, value, onChange }) {
  const [state, setState] = useState({ text: value, seen: value });
  const timer = useRef(null);
  // The value can also change from outside, such as by a link.
  if (value !== state.seen) setState({ text: value, seen: value });

  useEffect(() => () => clearTimeout(timer.current), []);

  function report(text, delay) {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setState({ text, seen: text.trim() });
      onChange(text.trim());
    }, delay);
  }

  return (
    <div className="relative w-full sm:w-64">
      <Search
        aria-hidden="true"
        className="text-ink-soft pointer-events-none absolute top-2.5 left-2.5 size-4"
      />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        maxLength={100}
        value={state.text}
        onChange={(event) => {
          setState({ ...state, text: event.target.value });
          report(event.target.value, DELAY_MS);
        }}
        onKeyDown={(event) => event.key === 'Enter' && report(state.text, 0)}
        className="border-line-strong bg-surface placeholder:text-ink-soft block h-9 w-full rounded-md border pr-3 pl-8.5 text-sm"
      />
    </div>
  );
}
