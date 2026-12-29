'use client';

import * as React from 'react';
import Link from 'next/link';
import { Bell } from 'lucide-react';
import { NotificationItem } from '@/types';
import { useAuth } from '@/components/providers/auth-provider';

interface NotificationBellProps {
  placement?: 'sidebar' | 'header';
}

const sharedNotifInFlight = new Map<string, Promise<any>>();
const sharedNotifCache = new Map<string, { data: any; fetchedAt: number }>();
const NOTIF_DEDUP_TTL_MS = 15_000;

export function clearNotificationBellCache(): void {
  sharedNotifInFlight.clear();
  sharedNotifCache.clear();
}

export function NotificationBell({ placement = 'header' }: NotificationBellProps) {
  const { user } = useAuth();
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [hasMoreNotifications, setHasMoreNotifications] = React.useState(false);
  const [loadingMoreNotifications, setLoadingMoreNotifications] = React.useState(false);
  const [showNotifications, setShowNotifications] = React.useState(false);
  const inFlightNotifRef = React.useRef<Promise<void> | null>(null);
  const lastFetchedAtRef = React.useRef<number>(0);
  const notificationRef = React.useRef<HTMLDivElement>(null);

  const fetchNotifications = React.useCallback(
    async (options: { offset?: number; append?: boolean; signal?: AbortSignal } = {}) => {
      if (!user?.id) return;
      if (!options.append && inFlightNotifRef.current) {
        return inFlightNotifRef.current;
      }
      const offset = options.offset ?? 0;
      const cacheKey = `${user.id}:${offset}`;
      const task = (async () => {
        try {
          if (options.append) setLoadingMoreNotifications(true);
          let data: any = null;
          if (!options.append) {
            const cached = sharedNotifCache.get(cacheKey);
            if (cached && Date.now() - cached.fetchedAt < NOTIF_DEDUP_TTL_MS) {
              data = cached.data;
            } else {
              let inflight = sharedNotifInFlight.get(cacheKey);
              if (!inflight) {
                inflight = fetch(`/api/workflow/notifications?limit=20&offset=${offset}`, {
                  cache: 'no-store',
                  signal: options.signal,
                })
                  .then((r) => (r.ok ? r.json().catch(() => null) : null))
                  .then((json) => {
                    if (json?.success) {
                      sharedNotifCache.set(cacheKey, { data: json, fetchedAt: Date.now() });
                    }
                    return json;
                  })
                  .finally(() => {
                    sharedNotifInFlight.delete(cacheKey);
                  });
                sharedNotifInFlight.set(cacheKey, inflight);
              }
              data = await inflight;
            }
          } else {
            const response = await fetch(`/api/workflow/notifications?limit=20&offset=${offset}`, {
              cache: 'no-store',
              signal: options.signal,
            });
            data = response.ok ? await response.json().catch(() => null) : null;
          }
          if (data?.success) {
            const incoming = Array.isArray(data.notifications) ? data.notifications : [];
            setNotifications((prev) => (options.append ? [...prev, ...incoming] : incoming));
            setUnreadCount(
              typeof data.unreadCount === 'number'
                ? data.unreadCount
                : incoming.filter((n: NotificationItem) => !n.is_read).length
            );
            setHasMoreNotifications(Boolean(data.hasMore));
            lastFetchedAtRef.current = Date.now();
          }
        } catch {
          // Isolate notification failures
        } finally {
          if (options.append) setLoadingMoreNotifications(false);
        }
      })();
      if (!options.append) {
        inFlightNotifRef.current = task.finally(() => {
          inFlightNotifRef.current = null;
        });
      }
      return task;
    },
    [user?.id]
  );

  React.useEffect(() => {
    if (!user?.id) return;
    let active = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const scheduleNext = () => {
      if (active) {
        timer = setTimeout(() => {
          if (active && document.visibilityState !== 'hidden') {
            void fetchNotifications({ signal: controller.signal }).finally(scheduleNext);
          } else {
            scheduleNext();
          }
        }, 60000);
      }
    };
    const initialTimer = setTimeout(() => {
      if (active && document.visibilityState !== 'hidden') {
        void fetchNotifications({ signal: controller.signal }).finally(scheduleNext);
      } else {
        scheduleNext();
      }
    }, 1000);

    return () => {
      active = false;
      clearTimeout(initialTimer);
      clearTimeout(timer);
      controller.abort();
    };
  }, [user?.id, fetchNotifications]);

  React.useEffect(() => {
    if (!showNotifications) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (notificationRef.current && !notificationRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showNotifications]);

  const buttonClasses =
    placement === 'sidebar'
      ? 'p-1.5 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors relative'
      : 'p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors relative';

  const popoverClasses =
    placement === 'sidebar'
      ? 'fixed left-3 right-3 bottom-16 lg:left-4 lg:right-auto lg:bottom-16 lg:w-80 rounded-xl bg-white shadow-2xl border border-slate-200 py-2 z-[60] text-xs text-slate-800'
      : 'fixed left-3 right-3 sm:absolute sm:left-auto sm:right-0 mt-2 sm:w-80 rounded-xl bg-white shadow-xl border border-slate-200 py-2 z-50 text-xs text-slate-800';

  return (
    <div className="relative" ref={notificationRef}>
      <button
        type="button"
        onClick={() => {
          const next = !showNotifications;
          setShowNotifications(next);
          if (next && Date.now() - lastFetchedAtRef.current > 5000) {
            void fetchNotifications();
          }
        }}
        className={buttonClasses}
        title="Notifications"
        aria-label="Notifications"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-red-500" />
        )}
      </button>

      {showNotifications && (
        <div className={popoverClasses}>
          <div className="px-4 py-2 border-b border-slate-100 font-bold text-slate-800 flex justify-between items-center">
            <span>Notifications ({unreadCount} new)</span>
            <button
              type="button"
              className="text-[10px] text-blue-600 hover:underline"
              onClick={async () => {
                try {
                  const response = await fetch('/api/workflow/notifications', { method: 'POST' });
                  if (response.ok) {
                    setNotifications((items) => items.map((n) => ({ ...n, is_read: true })));
                    setUnreadCount(0);
                  }
                } catch {}
              }}
            >
              Mark all read
            </button>
          </div>
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
            {notifications.length === 0 && (
              <p className="p-3 text-slate-500">No notifications yet.</p>
            )}
            {notifications.map((notification) => (
              <Link
                key={notification.id}
                href={notification.action_url || '#'}
                className="block p-3 hover:bg-slate-50 transition-colors"
                onClick={() => setShowNotifications(false)}
              >
                <p className="font-semibold text-slate-800">{notification.title}</p>
                <p className="text-slate-500 mt-0.5">{notification.message}</p>
                <span className="text-[10px] text-slate-400 mt-1 block">
                  {new Date(notification.created_at).toLocaleString()}
                </span>
              </Link>
            ))}
            {hasMoreNotifications && (
              <div className="p-2 text-center">
                <button
                  type="button"
                  disabled={loadingMoreNotifications}
                  onClick={() =>
                    void fetchNotifications({ offset: notifications.length, append: true })
                  }
                  className="text-[11px] font-medium text-[#0A6ED1] hover:underline disabled:opacity-50"
                >
                  {loadingMoreNotifications ? 'Loading...' : 'Load older notifications'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

