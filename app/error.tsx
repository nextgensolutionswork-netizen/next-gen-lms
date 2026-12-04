'use client';

import * as React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function GlobalAppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    console.error('[GlobalAppError]', error?.message);
  }, [error]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-6 text-center space-y-4">
        <div className="h-12 w-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Unable to load page</h2>
        <p className="text-xs text-slate-600">
          {error?.message || 'An unexpected application error occurred. Please retry or return to the login workspace.'}
        </p>
        <div className="flex items-center justify-center gap-2 pt-2">
          <Button variant="sap" size="sm" onClick={() => reset()}>
            <RefreshCw className="h-4 w-4 mr-1.5" />
            Try Again
          </Button>
          <a href="/login">
            <Button variant="outline" size="sm">
              Back to Sign In
            </Button>
          </a>
        </div>
      </div>
    </div>
  );
}
