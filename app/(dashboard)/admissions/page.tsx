'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';

export default function AdmissionsRedirectPage() {
  const router = useRouter();

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const search = params.get('search')?.trim();
    const target = search
      ? `/students?search=${encodeURIComponent(search)}`
      : '/students';
    router.replace(target);
  }, [router]);

  return null;
}
