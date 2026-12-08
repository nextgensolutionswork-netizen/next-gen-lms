'use client';

import { getRoleLabel } from '@/lib/utils/role-labels';
import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Bell, Search, CheckCircle2, LogOut, Menu } from 'lucide-react';
import { UserRole, NotificationItem } from '@/types';
import { useAuth } from '@/components/providers/auth-provider';

interface HeaderProps {
  currentRole: UserRole;
  currentUserName: string;
  avatar?: string;
  onOpenNavigation?: () => void;
  navigationOpen?: boolean;
  onToggleSidebar?: () => void;
  sidebarCollapsed?: boolean;
}

export function Header({
  currentRole,
  currentUserName,
  avatar,
  onOpenNavigation,
  navigationOpen,
  onToggleSidebar,
  sidebarCollapsed = false,
}: HeaderProps) {
  const { logout, user } = useAuth();
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [hasMoreNotifications, setHasMoreNotifications] = React.useState(false);
  const [loadingMoreNotifications, setLoadingMoreNotifications] = React.useState(false);
  const inFlightNotifRef = React.useRef<Promise<void> | null>(null);
  const lastFetchedAtRef = React.useRef<number>(0);

  const fetchNotifications = React.useCallback(
    async (options: { offset?: number; append?: boolean; signal?: AbortSignal } = {}) => {
      if (!user?.id) return;
      if (!options.append && inFlightNotifRef.current) {
        return inFlightNotifRef.current;
      }
      const offset = options.offset ?? 0;
      const task = (async () => {
        try {
          if (options.append) setLoadingMoreNotifications(true);
          const response = await fetch(`/api/workflow/notifications?limit=20&offset=${offset}`, {
            cache: 'no-store',
            signal: options.signal,
          });
          const data = await response.json().catch(() => null);
          if (response.ok && data?.success) {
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
          // Isolate notification failures from layout and primary pages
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
    // Defer initial notification fetch slightly so primary page API requests get network priority
    const initialTimer = setTimeout(() => {
      if (active && document.visibilityState !== 'hidden') {
        void fetchNotifications({ signal: controller.signal }).finally(scheduleNext);
      } else {
        scheduleNext();
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(initialTimer);
      clearTimeout(timer);
      controller.abort();
    };
  }, [user?.id, fetchNotifications]);
  const [showNotifications, setShowNotifications] = React.useState(false);
  const notificationRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!showNotifications) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (notificationRef.current && !notificationRef.current.contains(event.target as Node)) {
        setShowNotifications(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowNotifications(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showNotifications]);

  return (
    <header className="min-h-16 gap-2 border-b border-slate-200 bg-white px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between sticky top-0 z-40 print:hidden">
      <div className="flex items-center gap-2 min-w-0 flex-1 max-w-md">
        {onOpenNavigation && (
          <button
            type="button"
            aria-label="Open navigation"
            aria-controls="mobile-navigation"
            aria-expanded={navigationOpen}
            onClick={onOpenNavigation}
            className="lg:hidden rounded-lg border border-slate-200 p-2 hover:bg-slate-100 text-slate-600 transition-colors"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}
        {sidebarCollapsed && onToggleSidebar && (
          <button
            type="button"
            aria-label="Expand sidebar"
            title="Expand sidebar"
            onClick={onToggleSidebar}
            className="hidden lg:flex items-center justify-center rounded-lg border border-slate-200 p-2 hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors shrink-0"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}
        {/* Search Input */}
        <div className="relative w-full max-w-96">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search students, admissions, leads, receipts, batches..."
            className="w-full pl-9 pr-4 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1] focus:bg-white transition-all"
          />
        </div>
      </div>

      {/* Quick Actions & User Indicators */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-4">
        {/* Notifications */}
        <div className="relative" ref={notificationRef}>
          <button
            onClick={() => {
              const next = !showNotifications;
              setShowNotifications(next);
              if (next && Date.now() - lastFetchedAtRef.current > 5000) {
                void fetchNotifications();
              }
            }}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 transition-colors relative"
            title="Notifications"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-red-500" />}
          </button>

          {showNotifications && (
            <div className="fixed left-3 right-3 sm:absolute sm:left-auto sm:right-0 mt-2 sm:w-80 rounded-xl bg-white shadow-xl border border-slate-200 py-2 z-50 text-xs">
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
                {notifications.length === 0 && <p className="p-3 text-slate-500">No notifications yet.</p>}
                {notifications.map((notification) => (
                  <Link key={notification.id} href={notification.action_url || '#'} className="block p-3 hover:bg-slate-50 transition-colors" onClick={() => setShowNotifications(false)}>
                    <p className="font-semibold text-slate-800">{notification.title}</p>
                    <p className="text-slate-500 mt-0.5">{notification.message}</p>
                    <span className="text-[10px] text-slate-400 mt-1 block">{new Date(notification.created_at).toLocaleString()}</span>
                  </Link>
                ))}
                {hasMoreNotifications && (
                  <div className="p-2 text-center">
                    <button
                      type="button"
                      disabled={loadingMoreNotifications}
                      onClick={() => void fetchNotifications({ offset: notifications.length, append: true })}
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

        {/* User Badge */}
        <div className="flex items-center space-x-2 pl-2 border-l border-slate-200">
          {avatar ? (
            <Image
              width={32}
              height={32}
              src={avatar}
              alt={currentUserName}
              className="h-8 w-8 rounded-full object-cover shadow-sm border border-slate-200"
            />
          ) : (
            <div className="h-8 w-8 rounded-full bg-gradient-to-tr from-[#0A6ED1] to-blue-500 flex items-center justify-center font-bold text-white text-xs shadow-sm">
              {currentUserName.charAt(0)}
            </div>
          )}
          <div className="hidden sm:block text-left">
            <p className="text-xs font-bold text-slate-800 leading-tight">{currentUserName}</p>
            <p className="text-[10px] font-medium text-slate-500 capitalize">{getRoleLabel(currentRole)}</p>
          </div>
        </div>

        {/* Sign Out Action */}
        <button
          onClick={() => logout()}
          className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:text-red-600 hover:bg-red-50 hover:border-red-200 text-xs font-medium transition-colors"
          title="Sign out of account"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Sign Out</span>
        </button>
      </div>
    </header>
  );
}
