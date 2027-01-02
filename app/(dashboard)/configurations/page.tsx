'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Users,
  BookOpen,
  Layers,
  Landmark,
  Building2,
  Server,
  Settings,
  UserCheck,
  Briefcase,
  ArrowRight,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/components/providers/auth-provider';
import { getRoleLabel } from '@/lib/utils/role-labels';

type ConfigTab =
  | 'overview'
  | 'sales'
  | 'consultants'
  | 'courses'
  | 'banks'
  | 'institutes';

interface UserSummary {
  id: string;
  full_name: string;
  email: string;
  role: string;
  is_active?: boolean;
}

interface CourseSummary {
  id: string;
  course_name: string;
  course_code?: string;
  category?: string;
  price?: number;
  status?: string;
  modules?: Array<{ id?: string; title?: string; module_name?: string }>;
}

interface BankSummary {
  id: string;
  account_holder_name?: string;
  bank_name?: string;
  account_number?: string;
  upi_id?: string;
  is_verified?: boolean;
  is_archived?: boolean;
  verification_status?: string;
}

interface InstituteSummary {
  id: string;
  name: string;
  code?: string;
  tagline?: string;
  is_active?: boolean;
}

export default function ConfigurationsPage() {
  const { role } = useAuth();
  const isAllowed = role === 'super_admin' || role === 'admin';

  const [activeTab, setActiveTab] = React.useState<ConfigTab>('overview');
  const [loading, setLoading] = React.useState(true);
  const [users, setUsers] = React.useState<UserSummary[]>([]);
  const [courses, setCourses] = React.useState<CourseSummary[]>([]);
  const [banks, setBanks] = React.useState<BankSummary[]>([]);
  const [institutes, setInstitutes] = React.useState<InstituteSummary[]>([]);
  const [error, setError] = React.useState<string | null>(null);

  const loadAll = React.useCallback(async () => {
    if (!isAllowed) return;
    setLoading(true);
    setError(null);
    try {
      const [uRes, cRes, bRes, iRes] = await Promise.all([
        fetch('/api/users', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch('/api/academics/courses', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch('/api/settings/bank-accounts', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch('/api/settings/institutes', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
      ]);
      setUsers(Array.isArray(uRes?.users) ? uRes.users : []);
      setCourses(Array.isArray(cRes?.courses) ? cRes.courses : Array.isArray(cRes?.data) ? cRes.data : []);
      setBanks(Array.isArray(bRes?.accounts) ? bRes.accounts : Array.isArray(bRes?.bankAccounts) ? bRes.bankAccounts : []);
      setInstitutes(Array.isArray(iRes?.institutes) ? iRes.institutes : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load configuration summary.');
    } finally {
      setLoading(false);
    }
  }, [isAllowed]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  const salesFolks = React.useMemo(
    () => users.filter((u) => u.role === 'counsellor' || u.role === 'counsellor_lead'),
    [users]
  );
  const consultants = React.useMemo(
    () => users.filter((u) => u.role === 'consultant'),
    [users]
  );
  const activeBanks = React.useMemo(
    () => banks.filter((b) => !b.is_archived),
    [banks]
  );
  const moduleCount = React.useMemo(
    () => courses.reduce((sum, c) => sum + (Array.isArray(c.modules) ? c.modules.length : 0), 0),
    [courses]
  );

  if (!isAllowed) {
    return (
      <div className="p-8 max-w-xl mx-auto">
        <Card className="border-rose-200 bg-rose-50/50">
          <CardContent className="p-6 text-center space-y-2">
            <ShieldAlert className="h-8 w-8 text-rose-600 mx-auto" />
            <h1 className="text-lg font-bold text-slate-900">Access Restricted</h1>
            <p className="text-xs text-slate-600">
              Only Super Admin and Admin users can access centralized Configurations.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const tabs: Array<{ id: ConfigTab; label: string; count?: number }> = [
    { id: 'overview', label: 'All Configurations' },
    { id: 'sales', label: 'Sales Folks', count: salesFolks.length },
    { id: 'consultants', label: 'Consultants', count: consultants.length },
    { id: 'courses', label: 'Courses & Modules', count: courses.length },
    { id: 'banks', label: 'Bank Accounts', count: activeBanks.length },
    { id: 'institutes', label: 'Institutes', count: institutes.length },
  ];

  const cards = [
    {
      title: 'Sales Folks',
      description: 'Manage counsellors, team leads, and sales access.',
      count: salesFolks.length,
      unit: 'members',
      href: '/users',
      cta: 'Manage Sales Folks',
      icon: Users,
      accent: 'text-emerald-600 bg-emerald-50',
      tab: 'sales' as ConfigTab,
    },
    {
      title: 'Consultants',
      description: 'Manage student consultants, mentors, and course scopes.',
      count: consultants.length,
      unit: 'consultants',
      href: '/users',
      cta: 'Manage Consultants',
      icon: Briefcase,
      accent: 'text-indigo-600 bg-indigo-50',
      tab: 'consultants' as ConfigTab,
    },
    {
      title: 'Courses & Modules',
      description: 'Configure SAP courses, syllabus modules, pricing, and discount limits.',
      count: courses.length,
      unit: moduleCount > 0 ? `courses (${moduleCount} modules)` : 'courses',
      href: '/academics/courses',
      cta: 'Manage Courses & Modules',
      icon: BookOpen,
      accent: 'text-blue-600 bg-blue-50',
      tab: 'courses' as ConfigTab,
    },
    {
      title: 'Bank Accounts',
      description: 'Configure receiving bank presets, UPI details, and verification status.',
      count: activeBanks.length,
      unit: 'accounts',
      href: '/settings',
      cta: 'Manage Bank Accounts',
      icon: Landmark,
      accent: 'text-amber-600 bg-amber-50',
      tab: 'banks' as ConfigTab,
    },
    {
      title: 'Institutes & Branding',
      description: 'Manage institute brands, logos, GST details, prefixes, and signatories.',
      count: institutes.length,
      unit: 'institutes',
      href: '/settings',
      cta: 'Open Institute Settings',
      icon: Building2,
      accent: 'text-teal-600 bg-teal-50',
      tab: 'institutes' as ConfigTab,
    },
    {
      title: 'Batches & Schedules',
      description: 'Configure cohorts, training modes, capacities, and trainer assignments.',
      count: undefined,
      unit: '',
      href: '/academics/batches',
      cta: 'Manage Batches',
      icon: Layers,
      accent: 'text-sky-600 bg-sky-50',
    },
    {
      title: 'SAP Lab Servers',
      description: 'Configure lab systems, server pricing masters, and validity tiers.',
      count: undefined,
      unit: '',
      href: '/academics/sap-servers',
      cta: 'Manage SAP Servers',
      icon: Server,
      accent: 'text-violet-600 bg-violet-50',
    },
    {
      title: 'All Staff & Roles',
      description: 'Manage Admins, Accountants, Trainers, Onboarding, and Placement staff.',
      count: users.length,
      unit: 'total users',
      href: '/users',
      cta: 'Open Staff & Roles',
      icon: UserCheck,
      accent: 'text-slate-700 bg-slate-100',
    },
    {
      title: 'System Settings',
      description: 'Notification preferences, invoice/receipt terms, timezone, and backups.',
      count: undefined,
      unit: '',
      href: '/settings',
      cta: 'Open System Settings',
      icon: Settings,
      accent: 'text-rose-600 bg-rose-50',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Configurations</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Centralized hub for Sales Folks, Consultants, Courses &amp; Modules, Banks, Institutes, and Platform Settings.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadAll()}
          disabled={loading}
          className="text-xs gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 ${
              activeTab === tab.id
                ? 'bg-[#0A6ED1] text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  activeTab === tab.id ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {cards.map((item) => {
            const Icon = item.icon;
            return (
              <Card key={item.title} className="flex flex-col justify-between hover:shadow-md transition-shadow">
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${item.accent}`}>
                      <Icon className="h-4.5 w-4.5" />
                    </div>
                    {typeof item.count === 'number' && (
                      <Badge variant="secondary" className="text-[11px] font-semibold">
                        {loading ? '...' : `${item.count} ${item.unit}`}
                      </Badge>
                    )}
                  </div>
                  <CardTitle className="text-base pt-2">{item.title}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col justify-between flex-1 gap-4 pt-0">
                  <p className="text-xs text-slate-500 leading-relaxed">{item.description}</p>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    {item.tab ? (
                      <button
                        type="button"
                        onClick={() => setActiveTab(item.tab!)}
                        className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                      >
                        Quick View
                      </button>
                    ) : (
                      <span />
                    )}
                    <Link
                      href={item.href}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A6ED1] hover:underline"
                    >
                      {item.cta}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {(activeTab === 'sales' || activeTab === 'consultants') && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base">
                {activeTab === 'sales' ? 'Sales Folks' : 'Consultants'}
              </CardTitle>
              <p className="text-xs text-slate-500">
                Add, edit, activate/deactivate, or update course scopes via Staff &amp; Roles.
              </p>
            </div>
            <Link
              href="/users"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0A6ED1] text-white text-xs font-semibold hover:bg-[#085CAF]"
            >
              Manage in Staff &amp; Roles
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Email</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(activeTab === 'sales' ? salesFolks : consultants).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                        {loading ? 'Loading...' : 'No members found.'}
                      </td>
                    </tr>
                  ) : (
                    (activeTab === 'sales' ? salesFolks : consultants).map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{u.full_name}</td>
                        <td className="px-4 py-2.5 text-slate-600">{u.email}</td>
                        <td className="px-4 py-2.5">
                          <Badge variant="outline">{getRoleLabel(u.role as any)}</Badge>
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={u.is_active === false ? 'secondary' : 'success'}>
                            {u.is_active === false ? 'Inactive' : 'Active'}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {activeTab === 'courses' && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base">Courses &amp; Modules</CardTitle>
              <p className="text-xs text-slate-500">
                Create/edit courses, pricing, syllabus modules, and Sales discount limits.
              </p>
            </div>
            <Link
              href="/academics/courses"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0A6ED1] text-white text-xs font-semibold hover:bg-[#085CAF]"
            >
              Manage Courses &amp; Modules
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Course</th>
                    <th className="px-4 py-2.5">Code</th>
                    <th className="px-4 py-2.5">Category</th>
                    <th className="px-4 py-2.5 text-right">Fee</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {courses.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                        {loading ? 'Loading...' : 'No courses found.'}
                      </td>
                    </tr>
                  ) : (
                    courses.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{c.course_name}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">{c.course_code || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-600">{c.category || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                          {typeof c.price === 'number' ? `₹${c.price.toLocaleString('en-IN')}` : '—'}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={c.status === 'Published' ? 'success' : 'secondary'}>
                            {c.status || 'Active'}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {activeTab === 'banks' && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base">Authorized Bank Accounts</CardTitle>
              <p className="text-xs text-slate-500">
                Verify, add, or update bank account presets inside Institute Settings.
              </p>
            </div>
            <Link
              href="/settings"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0A6ED1] text-white text-xs font-semibold hover:bg-[#085CAF]"
            >
              Manage Bank Accounts
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Account Holder</th>
                    <th className="px-4 py-2.5">Bank</th>
                    <th className="px-4 py-2.5">Account #</th>
                    <th className="px-4 py-2.5">UPI</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeBanks.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                        {loading ? 'Loading...' : 'No bank accounts found.'}
                      </td>
                    </tr>
                  ) : (
                    activeBanks.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{b.account_holder_name || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-600">{b.bank_name || '—'}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">{b.account_number || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-600">{b.upi_id || '—'}</td>
                        <td className="px-4 py-2.5">
                          <Badge variant={b.is_verified ? 'success' : 'warning'}>
                            {b.is_verified ? 'Verified' : 'Pending Verification'}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {activeTab === 'institutes' && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base">Institutes &amp; Branding</CardTitle>
              <p className="text-xs text-slate-500">
                Add or edit institute brands, logos, GSTIN, and terms in Institute Settings.
              </p>
            </div>
            <Link
              href="/settings"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0A6ED1] text-white text-xs font-semibold hover:bg-[#085CAF]"
            >
              Manage Institutes
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-2.5">Institute Name</th>
                    <th className="px-4 py-2.5">Code</th>
                    <th className="px-4 py-2.5">Tagline</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {institutes.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                        {loading ? 'Loading...' : 'No institutes configured.'}
                      </td>
                    </tr>
                  ) : (
                    institutes.map((inst) => (
                      <tr key={inst.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{inst.name}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">{inst.code || '—'}</td>
                        <td className="px-4 py-2.5 text-slate-600">{inst.tagline || '—'}</td>
                        <td className="px-4 py-2.5">
                          <Badge variant={inst.is_active === false ? 'secondary' : 'success'}>
                            {inst.is_active === false ? 'Inactive' : 'Active'}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
