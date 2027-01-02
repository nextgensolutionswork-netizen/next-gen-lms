'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';

export interface GlobalRecordDeletedDetail {
  moduleKey?: string;
  tableName?: string;
  deletedIds?: string[];
  affectedCount?: number;
  actorId?: string;
  timestamp?: string;
}

const GLOBAL_SYNC_EVENT = 'erp:record-deleted';

/**
 * Single-instance SSE listener for global-sync deletion events.
 * Mounted once in DashboardShell so all authenticated tabs stay synchronized
 * without duplicate EventSource subscriptions.
 */
export function GlobalSyncListener({ userId }: { userId?: string }) {
  const router = useRouter();
  const refreshTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (!userId || typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }

    const source = new EventSource('/api/realtime/stream?topics=global-sync');

    const scheduleRouterRefresh = () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        router.refresh();
      }, 250);
    };

    const handleRecordDeleted = (evt: MessageEvent) => {
      try {
        const parsed = JSON.parse(evt.data);
        const detail = (parsed?.payload || parsed || {}) as GlobalRecordDeletedDetail;
        window.dispatchEvent(new CustomEvent<GlobalRecordDeletedDetail>(GLOBAL_SYNC_EVENT, { detail }));
        scheduleRouterRefresh();
      } catch {
        // Ignore malformed SSE payload
      }
    };

    source.addEventListener('record_deleted', handleRecordDeleted as EventListener);

    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
      source.removeEventListener('record_deleted', handleRecordDeleted as EventListener);
      source.close();
    };
  }, [userId, router]);

  return null;
}

/**
 * Hook for client pages to refresh their local state when a global deletion occurs
 * (either in the current browser session or streamed via /api/realtime/stream).
 */
export function useGlobalRecordDeletedSync(onDeleted: (detail: GlobalRecordDeletedDetail) => void) {
  const callbackRef = React.useRef(onDeleted);

  React.useEffect(() => {
    callbackRef.current = onDeleted;
  }, [onDeleted]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (evt: Event) => {
      const custom = evt as CustomEvent<GlobalRecordDeletedDetail>;
      callbackRef.current(custom.detail || {});
    };
    window.addEventListener(GLOBAL_SYNC_EVENT, handler);
    return () => window.removeEventListener(GLOBAL_SYNC_EVENT, handler);
  }, []);
}
