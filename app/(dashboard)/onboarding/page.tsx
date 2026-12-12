'use client';

import { getRoleLabel } from '@/lib/utils/role-labels';
import * as React from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Users,
  Database,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/providers/auth-provider';
import { UserProfile } from '@/types';
import {
  getUnbackfilledAdmissionsCount,
  backfillLegacyAdmissions,
} from '@/lib/services/onboarding-client';
import { EnterpriseOnboardingWorkspace } from '@/components/onboarding/enterprise-onboarding-workspace';

export default function OnboardingPage() {
  const { user, role } = useAuth();

  const [unbackfilledCount, setUnbackfilledCount] = React.useState<number>(0);
  const [isBackfilling, setIsBackfilling] = React.useState<boolean>(false);
  const [pageSuccessMsg, setPageSuccessMsg] = React.useState<string | null>(null);
  const [pageErrorMsg, setPageErrorMsg] = React.useState<string | null>(null);

  const currentUserProfile = React.useMemo<UserProfile>(
    () =>
      user || {
        id: 'usr-admin',
        email: 'admin@next-generpsolutions.com',
        full_name: 'Priya Nair (Operations Head)',
        role: (role as UserProfile['role']) || 'admin',
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    [user, role]
  );

  const isAdmin = currentUserProfile.role === 'super_admin' || currentUserProfile.role === 'admin';

  const loadBackfillCount = React.useCallback(async () => {
    if (!isAdmin) return;
    try {
      const unbackfilled = await getUnbackfilledAdmissionsCount(currentUserProfile);
      setUnbackfilledCount(unbackfilled);
    } catch (unbErr) {
      console.warn('Error fetching unbackfilled admissions count:', unbErr);
    }
  }, [currentUserProfile, isAdmin]);

  React.useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadBackfillCount();
    });
    return () => {
      active = false;
    };
  }, [loadBackfillCount]);

  const handleBackfillAdmissions = async () => {
    if (!isAdmin) return;
    setIsBackfilling(true);
    setPageErrorMsg(null);
    setPageSuccessMsg(null);
    try {
      const res = await backfillLegacyAdmissions(currentUserProfile);
      await loadBackfillCount();
      setPageSuccessMsg(res.message);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to backfill legacy admissions';
      setPageErrorMsg(message);
    } finally {
      setIsBackfilling(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Student Onboarding &amp; Handoff Workspace
            </h1>
            <Badge
              variant="outline"
              className="bg-teal-50 text-teal-800 border-teal-300 text-xs uppercase font-semibold"
            >
              {getRoleLabel(currentUserProfile.role)}
            </Badge>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Unified Student Register, Admissions Register, 7-Activity Tracker, Server Renewals &amp; Historical Reconciliation
          </p>
        </div>

        <div className="flex items-center space-x-2">
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleBackfillAdmissions}
              disabled={isBackfilling || unbackfilledCount === 0}
              className="text-xs flex items-center space-x-1.5 hover:bg-amber-50 hover:text-amber-800"
              title={
                unbackfilledCount > 0
                  ? `${unbackfilledCount} legacy admissions pending onboarding sync`
                  : 'All legacy admissions synced'
              }
            >
              <Database className="h-3.5 w-3.5 text-blue-600" />
              <span>Import / Sync Unassigned Admissions</span>
              {unbackfilledCount > 0 && (
                <Badge
                  variant="outline"
                  className="ml-1 bg-amber-100 text-amber-800 border-amber-300 text-[10px] py-0 px-1 font-bold"
                >
                  {unbackfilledCount}
                </Badge>
              )}
            </Button>
          )}
          <Link href="/onboarding?view=admissions">
            <Button variant="sap" size="sm" className="text-xs flex items-center space-x-1">
              <Users className="h-3.5 w-3.5" />
              <span>Admissions Register</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* Page-Level Feedback Messages */}
      {pageSuccessMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs font-medium flex items-center justify-between shadow-sm">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{pageSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setPageSuccessMsg(null)}
            className="text-emerald-700 hover:text-emerald-900 font-bold ml-2 text-sm leading-none"
          >
            ×
          </button>
        </div>
      )}

      {pageErrorMsg && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs font-medium flex items-center justify-between shadow-sm">
          <div className="flex items-center space-x-2">
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            <span>{pageErrorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setPageErrorMsg(null)}
            className="text-rose-700 hover:text-rose-900 font-bold ml-2 text-sm leading-none"
          >
            ×
          </button>
        </div>
      )}

      {/* Legacy Admission Backfill Banner (Admin Only) */}
      {isAdmin && unbackfilledCount > 0 && (
        <div className="p-4 bg-gradient-to-r from-amber-50 via-white to-blue-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start sm:items-center space-x-3.5">
            <div className="p-2.5 bg-amber-100 text-amber-800 rounded-lg shrink-0">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-bold text-slate-900">
                  {unbackfilledCount} Legacy Confirmed Admission{unbackfilledCount > 1 ? 's' : ''} Ready for Onboarding Sync
                </p>
                <Badge
                  variant="outline"
                  className="bg-amber-100 text-amber-800 border-amber-300 text-[10px] font-semibold"
                >
                  Requires Sync
                </Badge>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Admitted prior to onboarding lifecycle activation. 1-click sync creates individual audit checklist cases and automatically preserves verified batch, course, and payment details.
              </p>
            </div>
          </div>
          <Button
            variant="sap"
            size="sm"
            disabled={isBackfilling}
            onClick={handleBackfillAdmissions}
            className="text-xs shrink-0 flex items-center space-x-1.5 self-start sm:self-center font-semibold"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isBackfilling ? 'animate-spin' : ''}`} />
            <span>{isBackfilling ? 'Syncing Cases...' : `1-Click Sync (${unbackfilledCount})`}</span>
          </Button>
        </div>
      )}

      <React.Suspense fallback={null}>
        <EnterpriseOnboardingWorkspace />
      </React.Suspense>
    </div>
  );
}
