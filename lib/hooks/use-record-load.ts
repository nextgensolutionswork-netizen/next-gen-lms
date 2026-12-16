'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** Keep route/account changes and out-of-order responses from exposing stale records. */
export function useRecordLoad<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T | null>,
  timeoutMs = 20000
) {
  const request = useRef<AbortController | null>(null);
  const [state, setState] = useState<{ key: string | null; data: T | null; status: 'loading' | 'ready' | 'missing' | 'error'; error: string }>({ key: null, data: null, status: 'loading', error: '' });

  const executeLoad = useCallback(
    (targetKey: string, controller: AbortController, isActive: () => boolean) => {
      let timedOut = false;
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort();
              if (isActive()) {
                setState({
                  key: targetKey,
                  data: null,
                  status: 'error',
                  error: 'Request timed out while loading records. Please retry.',
                });
              }
            }, timeoutMs)
          : null;

      load(controller.signal)
        .then((data) => {
          if (timer) clearTimeout(timer);
          if (isActive() && !controller.signal.aborted) {
            setState({ key: targetKey, data, status: data === null ? 'missing' : 'ready', error: '' });
          }
        })
        .catch((error) => {
          if (timer) clearTimeout(timer);
          if (timedOut) return;
          if (isActive() && !controller.signal.aborted) {
            setState({
              key: targetKey,
              data: null,
              status: 'error',
              error: error instanceof Error ? error.message : 'Unable to load this record. Please retry.',
            });
          }
        });
    },
    [load, timeoutMs]
  );

  const reload = useCallback(() => {
    request.current?.abort();
    if (!key) return;
    const controller = new AbortController();
    request.current = controller;
    setState((prev) => ({
      key,
      data: prev.key === key ? prev.data : null,
      status: 'loading',
      error: '',
    }));
    executeLoad(key, controller, () => request.current === controller);
  }, [key, executeLoad]);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    request.current = controller;
    let active = true;
    executeLoad(key, controller, () => active);
    return () => {
      active = false;
      controller.abort();
    };
  }, [key, executeLoad]);

  const current = state.key === key && key !== null ? state : { data: null, status: 'loading' as const, error: '' };
  return { ...current, reload };
}
