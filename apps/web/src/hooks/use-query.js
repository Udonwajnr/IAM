'use client';

import { useCallback, useEffect, useEffectEvent, useState } from 'react';

const EMPTY = { key: null, data: undefined, error: null };

/**
 * Loads something from the API, and again when `key` changes. Requests that are
 * no longer needed are aborted. `key` must name everything `load` depends on;
 * null loads nothing.
 *
 * @param load Gets an abort signal.
 * @param options.keepPrevious Keep showing the last answer while the next one
 *   for another key is on its way. Only for pages and filters of one list.
 * @param options.refreshSeconds Load again and again, while the tab is visible.
 */
export function useQuery(key, load, { keepPrevious = false, refreshSeconds } = {}) {
  const [state, setState] = useState(EMPTY);
  const [attempt, setAttempt] = useState(0);
  const onLoad = useEffectEvent(load);

  useEffect(() => {
    if (key === null) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    onLoad(signal).then(
      (data) => {
        if (!signal.aborted) setState({ key, data, error: null });
      },
      (error) => {
        if (signal.aborted) return;
        // A failed update does not take away what is on the page.
        setState((last) => ({ key, data: last.key === key ? last.data : undefined, error }));
      },
    );
    return () => controller.abort();
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  useEffect(() => {
    if (!refreshSeconds) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, refreshSeconds * 1000);
    return () => clearInterval(timer);
  }, [refreshSeconds, reload]);

  const isCurrent = state.key === key;
  const data = isCurrent || keepPrevious ? state.data : undefined;
  return {
    data,
    error: isCurrent ? state.error : null,
    isLoading: data === undefined && !(isCurrent && state.error),
    /** `data` still belongs to the key before. */
    isStale: !isCurrent && data !== undefined,
    reload,
    /** Shows what a change returned, without asking again. */
    setData: useCallback((next) => setState({ key, data: next, error: null }), [key]),
  };
}

const FIRST = [null];

/**
 * A list of the API, page by page. The API gives only the way to the next page,
 * so the way back is remembered here.
 */
export function usePagedQuery(key, load, options) {
  const [visited, setVisited] = useState({ key, cursors: FIRST });
  const cursors = visited.key === key ? visited.cursors : FIRST;
  const cursor = cursors.at(-1);
  const query = useQuery(
    key === null ? null : `${key} ${cursor}`,
    (signal) => load({ cursor }, { signal }),
    { ...options, keepPrevious: true },
  );
  const nextCursor = query.data?.nextCursor ?? null;
  return {
    ...query,
    rows: query.data?.data,
    page: cursors.length,
    goNext:
      nextCursor && !query.isStale
        ? () => setVisited({ key, cursors: [...cursors, nextCursor] })
        : null,
    goPrevious:
      cursors.length > 1 ? () => setVisited({ key, cursors: cursors.slice(0, -1) }) : null,
  };
}
