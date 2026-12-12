'use client';

import * as React from 'react';
import { LogOut, Menu } from 'lucide-react';
import { UserRole } from '@/types';
import { useAuth } from '@/components/providers/auth-provider';
import { NotificationBell } from '@/components/layout/notification-bell';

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
  onOpenNavigation,
  navigationOpen,
}: HeaderProps) {
  const { logout } = useAuth();

  return (
    <header className="lg:hidden h-12 bg-white border-b border-slate-200 flex items-center justify-between px-3 sticky top-0 z-30 shadow-xs print:hidden">
      <div className="flex items-center gap-2">
        {onOpenNavigation && (
          <button
            type="button"
            onClick={onOpenNavigation}
            aria-label="Open navigation"
            aria-expanded={navigationOpen}
            aria-controls="mobile-navigation"
            className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}
        <span className="text-xs font-bold tracking-wide text-slate-800">NEXT-GEN ERP</span>
      </div>

      <div className="flex items-center gap-2">
        <NotificationBell placement="header" />
        <button
          type="button"
          onClick={() => logout()}
          className="flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50 text-slate-600 hover:text-red-600 hover:bg-red-50 text-xs font-medium transition-colors"
          title="Sign out of account"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </header>
  );
}
