'use client';

import { useEffect, useState } from 'react';
import { API_URL, isApiReachable } from '@/lib/api';

const TIMEOUT_MS = 5_000;

const STATES = {
  checking: { dot: 'bg-ink-soft', text: 'Checking the API' },
  reachable: { dot: 'bg-engrave-teal', text: 'The API is running' },
  unreachable: { dot: 'bg-engrave-rose', text: `The API is not responding at ${API_URL}` },
};

export function ApiStatus({ className = 'mt-10' }) {
  const [state, setState] = useState('checking');

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(TIMEOUT_MS)]);

    isApiReachable({ signal }).then((reachable) => {
      if (!controller.signal.aborted) setState(reachable ? 'reachable' : 'unreachable');
    });

    return () => controller.abort();
  }, []);

  const { dot, text } = STATES[state];

  return (
    <p role="status" className={`flex items-center gap-3 font-medium ${className}`}>
      <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${dot}`} />
      {text}
    </p>
  );
}
