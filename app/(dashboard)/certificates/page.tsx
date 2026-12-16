'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/providers/auth-provider';
import { DEFAULT_ROLE_ROUTES } from '@/lib/auth/rbac';

export default function CertificatesRemovedRedirectPage() {
  const router = useRouter();
  const { role } = useAuth();

  React.useEffect(() => {
    const target = (role && DEFAULT_ROLE_ROUTES[role]) || '/dashboard';
    router.replace(target);
  }, [role, router]);

  return null;
}
