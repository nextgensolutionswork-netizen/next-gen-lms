import React from 'react';
import { OnboardingWorkspaceShell } from '@/components/onboarding/onboarding-workspace-shell';

export const dynamic = 'force-dynamic';

export default function OnboardingPage() {
  return (
    <div className="min-h-screen bg-slate-50/60 p-4 sm:p-6">
      <div className="max-w-[1600px] mx-auto">
        <React.Suspense
          fallback={
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500">
              Loading Onboarding Workspace...
            </div>
          }
        >
          <OnboardingWorkspaceShell />
        </React.Suspense>
      </div>
    </div>
  );
}
