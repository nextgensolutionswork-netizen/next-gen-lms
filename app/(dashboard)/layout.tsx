import * as React from 'react';
import { redirect } from 'next/navigation';
import { getServerAuthenticatedUser } from '@/lib/auth/server-component-session';
import { DashboardShell } from '@/components/layout/dashboard-shell';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const initialUser = await getServerAuthenticatedUser();
  if (!initialUser) {
    redirect('/login?reason=session_expired');
  }

  return <DashboardShell initialUser={initialUser}>{children}</DashboardShell>;
}
