'use client';

import * as React from 'react';
import { Sidebar } from '@/components/layout/sidebar';
import { Header } from '@/components/layout/header';
import { GlobalSyncListener } from '@/components/layout/global-sync-listener';
import { useAuth } from '@/components/providers/auth-provider';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import type { UserProfile } from '@/types';

interface DashboardShellProps {
  initialUser: UserProfile;
  children: React.ReactNode;
}

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

export function DashboardShell({ initialUser, children }: DashboardShellProps) {
  const { role, user, hydrateServerUser } = useAuth();

  // Hydrate server-verified user before parent AuthProvider's useEffect triggers db.auth.getUser()
  useIsomorphicLayoutEffect(() => {
    hydrateServerUser(initialUser);
  }, [initialUser, hydrateServerUser]);

  const effectiveUser = user ?? initialUser;
  const effectiveRole = user ? role : initialUser.role;
  const userName = effectiveUser?.full_name || 'User';

  const pathname = usePathname();
  const drawer = React.useRef<HTMLDialogElement>(null);
  const [navigationOpen, setNavigationOpen] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('sidebar_collapsed');
        if (saved !== null) return saved === 'true';
      } catch {}
    }
    return false;
  });

  const handleToggleSidebar = React.useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sidebar_collapsed', String(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  React.useEffect(() => {
    const timer = setTimeout(() => { setNavigationOpen(false); }, 0);
    return () => clearTimeout(timer);
  }, [pathname]);

  React.useEffect(() => {
    const handleWheel = () => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && active.type === 'number') {
        active.blur();
      }
    };
    document.addEventListener('wheel', handleWheel, { passive: true });
    return () => document.removeEventListener('wheel', handleWheel);
  }, []);

  React.useEffect(() => {
    const dialog = drawer.current;
    if (!dialog) return;
    if (navigationOpen) dialog.showModal();
    else dialog.close();
    if (!navigationOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => { if (desktop.matches) setNavigationOpen(false); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => {
      document.body.style.overflow = previousOverflow;
      desktop.removeEventListener('change', closeOnDesktop);
    };
  }, [navigationOpen]);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 font-sans">
      <div
        className={`hidden lg:block print:hidden transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 sticky top-0 h-screen ${
          sidebarCollapsed ? 'w-0 opacity-0 pointer-events-none' : 'w-64 opacity-100'
        }`}
        aria-hidden={sidebarCollapsed}
      >
        <Sidebar
          currentRole={effectiveRole}
          currentUserName={userName}
          onToggleCollapse={handleToggleSidebar}
          collapsed={sidebarCollapsed}
          className="w-64 h-full"
        />
      </div>
      <dialog
        ref={drawer}
        id="mobile-navigation"
        aria-label="Main navigation"
        className="m-0 h-dvh max-h-none w-72 max-w-[90vw] border-0 p-0 bg-slate-900 backdrop:bg-slate-950/60 lg:hidden"
        onCancel={() => setNavigationOpen(false)}
        onClose={() => setNavigationOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget || (event.target as HTMLElement).closest('a')) setNavigationOpen(false);
        }}
      >
        <button type="button" onClick={() => setNavigationOpen(false)} aria-label="Close navigation" className="absolute right-2 top-2 z-10 rounded bg-slate-800 p-2 text-white">
          <X className="h-5 w-5" />
        </button>
        <Sidebar currentRole={effectiveRole} currentUserName={userName} className="w-full h-dvh" />
      </dialog>
      <div className="flex-1 flex flex-col min-w-0">
        {sidebarCollapsed && (
          <button
            type="button"
            onClick={handleToggleSidebar}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="hidden lg:flex fixed top-3 left-3 z-40 p-2 rounded-lg bg-slate-900 text-white shadow-md hover:bg-slate-800 transition-colors print:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
        )}
        <Header
          currentRole={effectiveRole}
          currentUserName={userName}
          onOpenNavigation={() => setNavigationOpen(true)}
          navigationOpen={navigationOpen}
          onToggleSidebar={handleToggleSidebar}
          sidebarCollapsed={sidebarCollapsed}
        />
        <main className="dashboard-content flex-1 min-w-0 w-full p-2 sm:p-3 xl:p-4">
          <GlobalSyncListener userId={effectiveUser?.id} />
          {children}
        </main>
      </div>
    </div>
  );
}
