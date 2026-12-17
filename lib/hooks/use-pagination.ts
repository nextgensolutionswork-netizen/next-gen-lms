'use client';

import * as React from 'react';
import { DEFAULT_PAGE_SIZE, DEFAULT_PAGE_SIZE_OPTIONS } from '@/components/ui/pagination';

export interface UsePaginationOptions {
  defaultPageSize?: number;
  paramPrefix?: string;
  syncUrl?: boolean;
}

export function usePagination(options?: UsePaginationOptions) {
  const defaultSize = options?.defaultPageSize ?? DEFAULT_PAGE_SIZE;
  const prefix = options?.paramPrefix ?? '';
  const syncUrl = options?.syncUrl ?? true;
  const pageParam = `${prefix}page`;
  const sizeParam = `${prefix}pageSize`;

  const [page, setPageState] = React.useState<number>(1);
  const [pageSize, setPageSizeState] = React.useState<number>(defaultSize);
  const hydratedRef = React.useRef(false);

  React.useEffect(() => {
    if (!syncUrl || typeof window === 'undefined') {
      hydratedRef.current = true;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const rawPage = Number(params.get(pageParam));
    const rawSize = Number(params.get(sizeParam));
    const timer = setTimeout(() => {
      if (Number.isInteger(rawPage) && rawPage >= 1) {
        setPageState(rawPage);
      }
      if (
        Number.isInteger(rawSize) &&
        (DEFAULT_PAGE_SIZE_OPTIONS as readonly number[]).includes(rawSize)
      ) {
        setPageSizeState(rawSize);
      }
      hydratedRef.current = true;
    }, 0);
    return () => clearTimeout(timer);
  }, [pageParam, sizeParam, syncUrl]);

  React.useEffect(() => {
    if (!syncUrl || typeof window === 'undefined' || !hydratedRef.current) return;
    const url = new URL(window.location.href);
    if (page <= 1) {
      url.searchParams.delete(pageParam);
    } else {
      url.searchParams.set(pageParam, String(page));
    }
    if (pageSize === defaultSize) {
      url.searchParams.delete(sizeParam);
    } else {
      url.searchParams.set(sizeParam, String(pageSize));
    }
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, '', nextUrl);
  }, [page, pageSize, defaultSize, pageParam, sizeParam, syncUrl]);

  const setPage = React.useCallback(
    (next: number | ((prev: number) => number)) => {
      setPageState((prev) => Math.max(1, typeof next === 'function' ? next(prev) : next));
    },
    []
  );

  const setPageSize = React.useCallback(
    (nextSize: number) => {
      const valid = Math.max(1, nextSize || defaultSize);
      setPageSizeState(valid);
      setPageState(1);
    },
    [defaultSize]
  );

  const resetPage = React.useCallback(() => {
    setPageState(1);
  }, []);

  return {
    page,
    pageSize,
    setPage,
    setPageSize,
    resetPage,
  };
}
