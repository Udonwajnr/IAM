'use client';

import { useCallback, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { isCancelled } from '@/lib/session';

/**
 * Runs a change, one at a time. `run` resolves to whether it worked, and never
 * rejects because of the API: `problem` then holds the `ApiError`.
 */
export function useAction(action) {
  const [state, setState] = useState({ isPending: false, problem: null });
  const isRunning = useRef(false);

  async function run(...input) {
    if (isRunning.current) return false;
    isRunning.current = true;
    setState({ isPending: true, problem: null });
    try {
      await action(...input);
      setState({ isPending: false, problem: null });
      return true;
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setState({ isPending: false, problem: null });
        throw err;
      }
      setState({ isPending: false, problem: isCancelled(err) ? null : err });
      return false;
    } finally {
      isRunning.current = false;
    }
  }

  const reset = useCallback(() => setState({ isPending: false, problem: null }), []);
  return { ...state, run, reset };
}
