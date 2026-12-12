'use client';

import React from 'react';
import Link from 'next/link';
import { Bell, Download, CheckCircle2, AlertTriangle, Server } from 'lucide-react';
import { downloadSafeCsv } from '@/lib/utils/excel-export';
import type { OnboardingWorkspaceData } from './types';

export function OnboardingTasksView({
  data,
  onRefresh,
}: {
  data: OnboardingWorkspaceData;
  onRefresh: () => void;
}) {
  const [dispatching, setDispatching] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  const overdueCases = (data.cases || []).filter((c) => c.status !== 'completed').slice(0, 20);
  const pendingServers = (data.sapAllocations || []).filter((a) => a.status === 'Pending Allocation').slice(0, 20);

  const handleDispatch = async () => {
    setDispatching(true);
    setMessage(null);
    try {
      const res = await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'dispatch_reminders', dryRun: false }),
      });
      const json = await res.json();
      if (json.success) {
        setMessage(`Dispatched ${json.count || 0} reminder notification(s).`);
        onRefresh();
      } else {
        setMessage(json.error || 'Reminder dispatch failed.');
      }
    } finally {
      setDispatching(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Tasks &amp; Automated SLA Reminders</h2>
          <p className="text-xs text-slate-500">
            Track pending student onboarding checklists, server provisioning tasks, and expiry reminders.
          </p>
        </div>
        <button
          type="button"
          disabled={dispatching}
          onClick={handleDispatch}
          className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0A6ED1] rounded-lg hover:bg-[#085bb0] inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <Bell className="h-3.5 w-3.5" />
          {dispatching ? 'Dispatching...' : 'Dispatch Due Reminders'}
        </button>
      </div>

      {message && (
        <div className="px-4 py-2.5 rounded-lg bg-sky-50 border border-sky-200 text-xs font-medium text-sky-900">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
              Training Onboarding Follow-ups ({overdueCases.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
            {overdueCases.map((c) => (
              <div key={c.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{c.student_name}</div>
                  <div className="text-[11px] text-slate-500">
                    {c.course_name} · {c.completion_percentage || 0}% complete
                  </div>
                </div>
                <Link
                  href={`/onboarding/${c.id}`}
                  className="px-2.5 py-1 text-[11px] font-semibold text-[#0A6ED1] border border-[#0A6ED1]/30 rounded-md"
                >
                  Open
                </Link>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
            <Server className="h-4 w-4 text-sky-600" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
              Pending SAP Server Activations ({pendingServers.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
            {pendingServers.map((a) => (
              <div key={a.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{a.student_name}</div>
                  <div className="text-[11px] text-slate-500">
                    {a.server_type || 'SAP ECC'} · {a.system_name}
                  </div>
                </div>
                <Link
                  href="/onboarding?view=servers&filter=pending"
                  className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md"
                >
                  Provision
                </Link>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function OnboardingReportsView({ data }: { data: OnboardingWorkspaceData }) {
  const empPerf = data.employeePerformance || [];
  const instPerf = data.institutePerformance || [];
  const coursePerf = data.coursePerformance || [];

  const exportPerformance = () => {
    downloadSafeCsv(
      'onboarding-employee-performance.csv',
      [
        'Employee',
        'Assigned Students',
        'Completed',
        'Pending',
        'Completion Rate %',
        'SAP Activations',
        'Server Renewals',
      ],
      empPerf.map((e: any) => [
        e.staffName,
        e.assignedStudents,
        e.completedStudents,
        e.pendingStudents,
        e.completionRate,
        e.sapActivations,
        e.serverRenewals,
      ])
    );
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Onboarding &amp; Server Performance Reports</h2>
          <p className="text-xs text-slate-500">
            Authoritative employee, institute, and course-level metrics.
          </p>
        </div>
        <button
          type="button"
          onClick={exportPerformance}
          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
        >
          <Download className="h-3.5 w-3.5" /> Export Employee CSV
        </button>
      </div>

      {/* Employee Performance */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-700">
          Employee Performance &amp; Server Output
        </div>
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">Employee</th>
              <th className="text-right px-3 py-2.5 font-semibold">Assigned</th>
              <th className="text-right px-3 py-2.5 font-semibold">Completed</th>
              <th className="text-right px-3 py-2.5 font-semibold">Pending</th>
              <th className="text-right px-3 py-2.5 font-semibold">SAP Activations</th>
              <th className="text-right px-3 py-2.5 font-semibold">Server Renewals</th>
              <th className="text-right px-4 py-2.5 font-semibold">Completion %</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {empPerf.map((e: any) => (
              <tr key={e.staffId} className="hover:bg-slate-50">
                <td className="px-4 py-2.5 font-semibold text-slate-900">{e.staffName}</td>
                <td className="px-3 py-2.5 text-right">{e.assignedStudents}</td>
                <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{e.completedStudents}</td>
                <td className="px-3 py-2.5 text-right text-amber-700 font-semibold">{e.pendingStudents}</td>
                <td className="px-3 py-2.5 text-right">{e.sapActivations}</td>
                <td className="px-3 py-2.5 text-right">{e.serverRenewals}</td>
                <td className="px-4 py-2.5 text-right font-semibold">{e.completionRate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Institute & Course Summaries */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-700">
            Institute Breakdown
          </div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2 font-semibold">Institute</th>
                <th className="text-right px-3 py-2 font-semibold">Total</th>
                <th className="text-right px-3 py-2 font-semibold">Completed</th>
                <th className="text-right px-4 py-2 font-semibold">Pending</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {instPerf.map((i: any) => (
                <tr key={i.name}>
                  <td className="px-4 py-2 font-medium">{i.name}</td>
                  <td className="px-3 py-2 text-right">{i.total}</td>
                  <td className="px-3 py-2 text-right text-emerald-700">{i.completed}</td>
                  <td className="px-4 py-2 text-right text-amber-700">{i.pending}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-700">
            Course Breakdown
          </div>
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2 font-semibold">Course</th>
                <th className="text-right px-3 py-2 font-semibold">Total</th>
                <th className="text-right px-3 py-2 font-semibold">Completed</th>
                <th className="text-right px-4 py-2 font-semibold">Pending</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {coursePerf.map((c: any) => (
                <tr key={c.name}>
                  <td className="px-4 py-2 font-medium">{c.name}</td>
                  <td className="px-3 py-2 text-right">{c.total}</td>
                  <td className="px-3 py-2 text-right text-emerald-700">{c.completed}</td>
                  <td className="px-4 py-2 text-right text-amber-700">{c.pending}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
