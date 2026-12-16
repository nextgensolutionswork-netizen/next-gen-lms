'use client';

import * as React from 'react';
import { Sidebar } from '@/components/layout/sidebar';
import { Header } from '@/components/layout/header';

import { useAuth } from '@/components/providers/auth-provider';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { role, user, isLoading } = useAuth();
  const userName = user?.full_name || 'User';
  const pathname = usePathname();
  const drawer = React.useRef<HTMLDialogElement>(null);
  const [navigationOpen, setNavigationOpen] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('sidebar_collapsed');
        if (saved !== null) return saved === 'true';
      } catch { }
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

  if (isLoading) {
    return (
      <div className="flex min-h-screen bg-slate-50 text-slate-900 font-sans">
        <aside className="hidden lg:flex w-64 flex-shrink-0 bg-slate-900 border-r border-slate-800 flex-col p-4 space-y-4">
          <div className="h-12 w-full rounded-lg bg-slate-800 animate-pulse" />
          <div className="space-y-2 pt-2">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-9 w-full rounded-lg bg-slate-800/80 animate-pulse" />
            ))}
          </div>
        </aside>
        <main className="flex-1 min-w-0 p-4 space-y-6" role="status" aria-label="Loading workspace">
          <div className="h-8 w-56 rounded-lg bg-slate-200 animate-pulse" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="h-20 rounded-xl bg-white border border-slate-200 p-3.5 animate-pulse space-y-2">
                <div className="h-3 w-24 bg-slate-200 rounded" />
                <div className="h-6 w-12 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
          <div className="h-64 rounded-xl bg-white border border-slate-200 p-4 animate-pulse space-y-3">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="h-8 w-full bg-slate-100 rounded" />
            ))}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 font-sans">
      <div
        className={`hidden lg:block print:hidden transition-all duration-300 ease-in-out overflow-hidden flex-shrink-0 sticky top-0 h-screen ${sidebarCollapsed ? 'w-0 opacity-0 pointer-events-none' : 'w-64 opacity-100'
          }`}
        aria-hidden={sidebarCollapsed}
      >
        <Sidebar
          currentRole={role}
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
        <Sidebar currentRole={role} currentUserName={userName} className="w-full h-dvh" />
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
          currentRole={role}
          currentUserName={userName}
          onOpenNavigation={() => setNavigationOpen(true)}
          navigationOpen={navigationOpen}
          onToggleSidebar={handleToggleSidebar}
          sidebarCollapsed={sidebarCollapsed}
        />
        <main className="dashboard-content flex-1 min-w-0 w-full p-2 sm:p-3 xl:p-4">
          {children}
        </main>
      </div>
    </div>
  );
}
