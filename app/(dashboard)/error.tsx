'use client';

import * as React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function DashboardRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error('[DashboardRouteError]', error?.message);
  }, [error]);

  return (
    <div className="p-8 max-w-lg mx-auto">
      <div className="bg-white rounded-xl border border-rose-200 shadow-xs p-6 text-center space-y-3">
        <div className="h-10 w-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h3 className="text-base font-bold text-slate-900">Workspace View Interrupted</h3>
        <p className="text-xs text-slate-600">
          {error?.message || 'A transient error prevented this dashboard view from rendering.'}
        </p>
        <Button variant="sap" size="sm" onClick={() => reset()}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
          Reload Section
        </Button>
      </div>
    </div>
  );
}
