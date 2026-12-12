'use client';

import React from 'react';
import {
  Search,
  Server,
  UserPlus,
  CheckCircle2,
  RefreshCw,
  Mail,
  Download,
  X,
  AlertCircle,
} from 'lucide-react';
import { downloadSafeCsv } from '@/lib/utils/excel-export';
import type { OnboardingWorkspaceData } from './types';

interface ServerManagementViewProps {
  data: OnboardingWorkspaceData;
  activeFilter: string;
  onFilterChange: (filter: string) => void;
  onRefresh: () => void;
  openNewModalSignal?: number;
}

const PRICING_TABLE: Record<'SAP ECC' | 'SAP S/4HANA', Record<1 | 3 | 6 | 12, number>> = {
  'SAP ECC': { 1: 500, 3: 1000, 6: 1800, 12: 3500 },
  'SAP S/4HANA': { 1: 1000, 3: 2500, 6: 4500, 12: 8000 },
};

export function ServerManagementView({
  data,
  activeFilter,
  onFilterChange,
  onRefresh,
  openNewModalSignal = 0,
}: ServerManagementViewProps) {
  const [search, setSearch] = React.useState('');
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // New Server-Only / Additional Server Modal state
  const [showNewModal, setShowNewModal] = React.useState(() => openNewModalSignal > 0);
  const [custQuery, setCustQuery] = React.useState('');
  const [custMatches, setCustMatches] = React.useState<any[]>([]);
  const [searchingCust, setSearchingCust] = React.useState(false);
  const [selectedMatch, setSelectedMatch] = React.useState<any | null>(null);
  const [custName, setCustName] = React.useState('');
  const [custMobile, setCustMobile] = React.useState('');
  const [custAltMobile, setCustAltMobile] = React.useState('');
  const [custEmail, setCustEmail] = React.useState('');
  const [serverType, setServerType] = React.useState<'SAP ECC' | 'SAP S/4HANA'>('SAP ECC');
  const [systemId, setSystemId] = React.useState('');
  const [clientNumber, setClientNumber] = React.useState('100');
  const [validityMonths, setValidityMonths] = React.useState<1 | 3 | 6 | 12>(1);
  const [paymentVerified, setPaymentVerified] = React.useState(false);
  const [paymentRef, setPaymentRef] = React.useState('');
  const [remarks, setRemarks] = React.useState('');
  const [submittingNew, setSubmittingNew] = React.useState(false);

  // Provision / Activate Modal state
  const [provisionAlloc, setProvisionAlloc] = React.useState<any | null>(null);
  const [provSystemId, setProvSystemId] = React.useState('');
  const [provClient, setProvClient] = React.useState('100');
  const [provSapUser, setProvSapUser] = React.useState('');
  const [provSapPass, setProvSapPass] = React.useState('');
  const [submittingProv, setSubmittingProv] = React.useState(false);

  const sapSystems = React.useMemo(() => data.sapSystems || [], [data.sapSystems]);
  const filteredSystems = React.useMemo(
    () =>
      sapSystems.filter((s: any) =>
        serverType === 'SAP S/4HANA'
          ? String(s.server_type || '').includes('S/4')
          : !String(s.server_type || '').includes('S/4')
      ),
    [sapSystems, serverType]
  );

  const effectiveSystemId = filteredSystems.some((s: any) => s.id === systemId)
    ? systemId
    : filteredSystems[0]?.id || '';
  const selectedSystem = filteredSystems.find((s: any) => s.id === effectiveSystemId);
  const effectiveClientNumber =
    clientNumber || selectedSystem?.default_client || (serverType === 'SAP S/4HANA' ? '800' : '100');

  const runCustomerSearch = async (q: string) => {
    setCustQuery(q);
    if (q.trim().length < 2) {
      setCustMatches([]);
      return;
    }
    setSearchingCust(true);
    try {
      const res = await fetch(
        `/api/onboarding/enterprise?view=customers&q=${encodeURIComponent(q.trim())}`,
        { credentials: 'same-origin', cache: 'no-store' }
      );
      const json = await res.json();
      if (json.success) {
        setCustMatches(json.customers || []);
      }
    } finally {
      setSearchingCust(false);
    }
  };

  const selectExistingCustomer = (m: any) => {
    setSelectedMatch(m);
    setCustName(m.fullName || '');
    setCustMobile(m.mobile || '');
    setCustAltMobile(m.alternateMobile || '');
    setCustEmail(m.email || '');
  };

  const handleCreateAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingNew(true);
    setToast(null);
    try {
      const sys = sapSystems.find((s: any) => s.id === effectiveSystemId);
      const res = await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'create_server_only_allocation',
          customerId: selectedMatch?.customerId || undefined,
          studentId: selectedMatch?.studentId || undefined,
          fullName: custName,
          mobile: custMobile,
          alternateMobile: custAltMobile || undefined,
          email: custEmail || undefined,
          instituteId: selectedMatch?.instituteId || undefined,
          instituteName: selectedMatch?.instituteName || undefined,
          systemId: effectiveSystemId,
          sapModule: sys?.sap_module || undefined,
          clientNumber: effectiveClientNumber,
          validityMonths,
          paymentVerified,
          paymentReference: paymentRef || undefined,
          remarks: remarks || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to create server allocation.');
      }
      setToast({ type: 'success', text: `Server allocation created for ${custName}.` });
      setShowNewModal(false);
      setSelectedMatch(null);
      setCustName('');
      setCustMobile('');
      setCustAltMobile('');
      setCustEmail('');
      setPaymentRef('');
      setRemarks('');
      onRefresh();
    } catch (err: any) {
      setToast({ type: 'error', text: err?.message || 'Failed to create server allocation.' });
    } finally {
      setSubmittingNew(false);
    }
  };

  const openProvisionModal = (alloc: any) => {
    setProvisionAlloc(alloc);
    setProvSystemId(alloc.system_id || sapSystems[0]?.id || '');
    setProvClient(alloc.client_number || (String(alloc.server_type || '').includes('S/4') ? '800' : '100'));
    setProvSapUser(
      alloc.sap_user_id && !String(alloc.sap_user_id).startsWith('PENDING_')
        ? alloc.sap_user_id
        : ''
    );
    setProvSapPass('');
  };

  const handleConfirmProvisioning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!provisionAlloc) return;
    setSubmittingProv(true);
    setToast(null);
    try {
      const res = await fetch('/api/academics/sap-allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'confirm_provisioning',
          allocation_id: provisionAlloc.id,
          system_id: provSystemId,
          client_number: provClient,
          sap_user_id: provSapUser,
          sap_password: provSapPass,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Provisioning failed.');
      }
      setToast({ type: 'success', text: `SAP access activated for ${provisionAlloc.student_name}.` });
      setProvisionAlloc(null);
      onRefresh();
    } catch (err: any) {
      setToast({ type: 'error', text: err?.message || 'Failed to activate server.' });
    } finally {
      setSubmittingProv(false);
    }
  };

  const handleSendDetails = async (allocationId: string) => {
    setBusyId(allocationId);
    setToast(null);
    try {
      const res = await fetch('/api/onboarding/enterprise', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'send_server_access_details', allocationId, resend: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to send access email.');
      setToast({ type: 'success', text: 'SAP server access details dispatched.' });
    } catch (err: any) {
      setToast({ type: 'error', text: err?.message || 'Could not send server details.' });
    } finally {
      setBusyId(null);
    }
  };

  const [{ today, in30 }] = React.useState(() => {
    const now = Date.now();
    return {
      today: new Date(now).toISOString().slice(0, 10),
      in30: new Date(now + 30 * 86400_000).toISOString().slice(0, 10),
    };
  });

  const visibleAllocations = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data.sapAllocations || []).filter((a: any) => {
      if (activeFilter === 'training_servers' && a.customer_type === 'server_only') return false;
      if (activeFilter === 'pending' && a.status !== 'Pending Allocation') return false;
      if (
        activeFilter === 'pending_extension' &&
        !(a.status === 'Pending Allocation' && (a.renewal_count > 0 || (a.applied_payment_ids?.length || 0) > 0))
      ) {
        return false;
      }
      if (
        activeFilter === 'renewals' &&
        !((a.renewal_count || 0) > 0 || (a.applied_payment_ids?.length || 0) > 0 || a.status === 'Active – Paid')
      ) {
        return false;
      }
      if (
        activeFilter === 'active' &&
        (a.status === 'Pending Allocation' ||
          a.status === 'Expired' ||
          (a.valid_to && String(a.valid_to) < today))
      ) {
        return false;
      }
      if (
        activeFilter === 'expiring_30d' &&
        (a.status === 'Pending Allocation' ||
          a.status === 'Expired' ||
          !a.valid_to ||
          String(a.valid_to) < today ||
          String(a.valid_to) > in30)
      ) {
        return false;
      }
      if (
        activeFilter === 'expired' &&
        (a.status === 'Pending Allocation' ||
          (a.status !== 'Expired' && (!a.valid_to || String(a.valid_to) >= today)))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        String(a.student_name || '').toLowerCase().includes(q) ||
        String(a.admission_number || '').toLowerCase().includes(q) ||
        String(a.customer_mobile || '').toLowerCase().includes(q) ||
        String(a.system_name || '').toLowerCase().includes(q) ||
        String(a.sap_user_id || '').toLowerCase().includes(q)
      );
    });
  }, [data.sapAllocations, activeFilter, search, today, in30]);

  const handleExport = () => {
    const headers = [
      'Customer / Student',
      'Type',
      'ID / Code',
      'Server Type',
      'System',
      'Client',
      'SAP User ID',
      'Status',
      'Valid From',
      'Valid To',
    ];
    const rows = visibleAllocations.map((a: any) => [
      a.student_name,
      a.customer_type === 'server_only' ? 'Server-Only' : 'Training Student',
      a.admission_number,
      a.server_type || 'SAP ECC',
      a.system_name,
      a.client_number,
      a.sap_user_id,
      a.status,
      a.valid_from || '',
      a.valid_to || '',
    ]);
    downloadSafeCsv(`sap-servers-${activeFilter || 'all'}.csv`, headers, rows);
  };

  const tabs = [
    { key: 'overview', label: 'All Servers' },
    { key: 'pending', label: `Pending Activation (${data.kpis.pendingServerActivations})` },
    { key: 'active', label: `Active (${data.kpis.activeServers})` },
    { key: 'expiring_30d', label: `Upcoming Renewals (${data.kpis.upcomingServerRenewals})` },
    { key: 'expired', label: `Expired (${data.kpis.expiredServerAccess})` },
    { key: 'customers', label: 'Server-Only Customers' },
    { key: 'history', label: `Renewal History (${data.kpis.totalServerRenewals})` },
  ];

  return (
    <div className="space-y-4">
      {toast && (
        <div
          className={`px-4 py-2.5 rounded-lg text-xs font-medium flex items-center justify-between border ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Sub-navigation tabs + actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => onFilterChange(t.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                (activeFilter || 'overview') === t.key
                  ? 'bg-[#0A6ED1] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0A6ED1] rounded-lg hover:bg-[#085bb0] inline-flex items-center gap-1.5"
          >
            <UserPlus className="h-3.5 w-3.5" /> New Server Allocation
          </button>
        </div>
      </div>

      {/* Search bar */}
      <div className="relative">
        <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by customer name, admission/customer code, mobile, SAP system or SAP User ID..."
          className="w-full pl-9 pr-4 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]/30"
        />
      </div>

      {/* Conditional view: All/Server-Only Customers vs Renewal History vs Server Allocations */}
      {activeFilter === 'customers' || activeFilter === 'all_customers' ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Code</th>
                <th className="text-left px-4 py-2.5 font-semibold">Customer Name</th>
                <th className="text-left px-4 py-2.5 font-semibold">Type</th>
                <th className="text-left px-4 py-2.5 font-semibold">Mobile</th>
                <th className="text-left px-4 py-2.5 font-semibold">Email</th>
                <th className="text-left px-4 py-2.5 font-semibold">Module</th>
                <th className="text-right px-4 py-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data.serverCustomers || []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No standalone server-only customers created yet. Click &ldquo;New Server Allocation&rdquo; to add one or link an existing student.
                  </td>
                </tr>
              ) : (
                (data.serverCustomers || []).map((c: any) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-[11px]">{c.customer_code}</td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{c.full_name}</td>
                    <td className="px-4 py-2.5">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px]">
                        {c.customer_type === 'training_student' ? 'Training Student' : 'Server-Only'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">{c.mobile}</td>
                    <td className="px-4 py-2.5">{c.email || '—'}</td>
                    <td className="px-4 py-2.5">{c.preferred_module || '—'}</td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          selectExistingCustomer({
                            customerId: c.id,
                            studentId: c.student_id,
                            fullName: c.full_name,
                            mobile: c.mobile,
                            alternateMobile: c.alternate_mobile,
                            email: c.email,
                            instituteId: c.institute_id,
                            instituteName: c.institute_name,
                          });
                          setShowNewModal(true);
                        }}
                        className="px-2.5 py-1 text-[11px] font-semibold text-[#0A6ED1] border border-[#0A6ED1]/30 rounded-md hover:bg-[#0A6ED1]/5"
                      >
                        + Add Server
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : activeFilter === 'history' ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Date</th>
                <th className="text-left px-4 py-2.5 font-semibold">Event</th>
                <th className="text-left px-4 py-2.5 font-semibold">Validity</th>
                <th className="text-right px-4 py-2.5 font-semibold">Amount</th>
                <th className="text-left px-4 py-2.5 font-semibold">New Expiry</th>
                <th className="text-left px-4 py-2.5 font-semibold">Processed By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(data.serverRenewalHistory || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No server activation or renewal events recorded yet.
                  </td>
                </tr>
              ) : (
                (data.serverRenewalHistory || []).map((h: any) => (
                  <tr key={h.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">{String(h.created_at || '').slice(0, 10)}</td>
                    <td className="px-4 py-2.5 font-medium capitalize">{String(h.event_type || '').replace('_', ' ')}</td>
                    <td className="px-4 py-2.5">{h.validity_months} Month(s)</td>
                    <td className="px-4 py-2.5 text-right font-semibold">
                      {h.is_complimentary ? 'Complimentary (₹0)' : `₹${h.amount}`}
                    </td>
                    <td className="px-4 py-2.5">{h.new_valid_to || '—'}</td>
                    <td className="px-4 py-2.5">{h.processed_by_name || 'System'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Customer / Student</th>
                <th className="text-left px-3 py-2.5 font-semibold">Channel</th>
                <th className="text-left px-3 py-2.5 font-semibold">Server &amp; System</th>
                <th className="text-left px-3 py-2.5 font-semibold">SAP User / Client</th>
                <th className="text-left px-3 py-2.5 font-semibold">Validity</th>
                <th className="text-left px-3 py-2.5 font-semibold">Status</th>
                <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleAllocations.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No SAP server allocations match the selected filter.
                  </td>
                </tr>
              ) : (
                visibleAllocations.slice(0, 100).map((a: any) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">{a.student_name}</div>
                      <div className="text-[11px] text-slate-500">{a.admission_number}</div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                          a.customer_type === 'server_only'
                            ? 'bg-purple-50 text-purple-700'
                            : 'bg-sky-50 text-sky-700'
                        }`}
                      >
                        {a.customer_type === 'server_only' ? 'Server-Only' : 'Training'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-800">{a.server_type || 'SAP ECC'}</div>
                      <div className="text-[11px] text-slate-500">{a.system_name}</div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">
                      <div>{a.sap_user_id}</div>
                      <div className="text-slate-500">Client {a.client_number}</div>
                    </td>
                    <td className="px-3 py-2.5 text-[11px]">
                      {a.valid_from ? (
                        <div>
                          {a.valid_from} → <span className="font-semibold">{a.valid_to}</span>
                        </div>
                      ) : (
                        <span className="text-slate-400">Starts on activation</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                          a.status === 'Pending Allocation'
                            ? 'bg-amber-50 text-amber-800'
                            : a.status === 'Expired'
                            ? 'bg-rose-50 text-rose-800'
                            : 'bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {a.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      {a.status === 'Pending Allocation' ? (
                        <button
                          type="button"
                          onClick={() => openProvisionModal(a)}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-[#0A6ED1] text-white rounded-md hover:bg-[#085bb0]"
                        >
                          Activate
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => handleSendDetails(a.id)}
                          className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1"
                        >
                          <Mail className="h-3 w-3" /> Send Details
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* New Server-Only / Existing Customer Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Allocate SAP Server (Existing Student / Server-Only Customer)
                </h3>
                <p className="text-xs text-slate-500">
                  Always search existing customers by mobile or email first to prevent duplicate accounts.
                </p>
              </div>
              <button type="button" onClick={() => setShowNewModal(false)}>
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </div>

            {/* Canonical Customer Lookup */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Step 1 — Identify Existing Student or Server Customer
              </label>
              <input
                type="text"
                value={custQuery}
                onChange={(e) => void runCustomerSearch(e.target.value)}
                placeholder="Type mobile number, email, LMS ID, or name..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />
              {searchingCust && <p className="text-[11px] text-slate-500">Searching canonical directory...</p>}
              {custMatches.length > 0 && (
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                  {custMatches.map((m, idx) => (
                    <button
                      key={`${m.customerId || m.studentId}-${idx}`}
                      type="button"
                      onClick={() => selectExistingCustomer(m)}
                      className="w-full text-left px-3 py-2 hover:bg-sky-50 flex items-center justify-between text-xs"
                    >
                      <div>
                        <span className="font-semibold text-slate-900">{m.fullName}</span>{' '}
                        <span className="text-slate-500">({m.mobile} · {m.customerCode})</span>
                      </div>
                      <span className="text-[11px] text-[#0A6ED1] font-medium">
                        {m.matchType === 'training_student' ? 'Training Student' : 'Server-Only'} · Select
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {selectedMatch && (
                <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5 flex items-center justify-between">
                  <span>
                    Reusing canonical record: <strong>{selectedMatch.fullName}</strong> ({selectedMatch.customerCode})
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedMatch(null)}
                    className="underline font-medium"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            <form onSubmit={handleCreateAllocation} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                  <input
                    required
                    value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number *</label>
                  <input
                    required
                    value={custMobile}
                    onChange={(e) => setCustMobile(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Alternate Mobile</label>
                  <input
                    value={custAltMobile}
                    onChange={(e) => setCustAltMobile(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    value={custEmail}
                    onChange={(e) => setCustEmail(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Server Type *</label>
                  <select
                    value={serverType}
                    onChange={(e) => setServerType(e.target.value as 'SAP ECC' | 'SAP S/4HANA')}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  >
                    <option value="SAP ECC">SAP ECC (Default Client 100)</option>
                    <option value="SAP S/4HANA">SAP S/4HANA (Default Client 800)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">SAP System *</label>
                  <select
                    required
                    value={effectiveSystemId}
                    onChange={(e) => setSystemId(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  >
                    {filteredSystems.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.system_name} ({s.sap_module || 'SAP'})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Validity Package *</label>
                  <select
                    value={validityMonths}
                    onChange={(e) => setValidityMonths(Number(e.target.value) as 1 | 3 | 6 | 12)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  >
                    {([1, 3, 6, 12] as const).map((m) => (
                      <option key={m} value={m}>
                        {m} Month{m > 1 ? 's' : ''} — ₹{PRICING_TABLE[serverType][m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Client Number *</label>
                  <input
                    required
                    value={effectiveClientNumber}
                    onChange={(e) => setClientNumber(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="flex items-center gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={paymentVerified}
                    onChange={(e) => setPaymentVerified(e.target.checked)}
                  />
                  Accountant Payment Verified
                </label>
                <input
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder="Receipt / UTR reference (optional)"
                  className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingNew}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0A6ED1] rounded-lg hover:bg-[#085bb0] disabled:opacity-50"
                >
                  {submittingNew ? 'Saving...' : 'Create Allocation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Activate / Provision Modal */}
      {provisionAlloc && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Activate SAP Server — {provisionAlloc.student_name}
              </h3>
              <button type="button" onClick={() => setProvisionAlloc(null)}>
                <X className="h-4 w-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={handleConfirmProvisioning} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">SAP System *</label>
                <select
                  required
                  value={provSystemId}
                  onChange={(e) => setProvSystemId(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                >
                  {sapSystems.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.system_name} ({s.server_type})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Client Number *</label>
                  <input
                    required
                    value={provClient}
                    onChange={(e) => setProvClient(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">SAP User ID *</label>
                  <input
                    required
                    value={provSapUser}
                    onChange={(e) => setProvSapUser(e.target.value)}
                    placeholder="e.g. FICO44_01"
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">SAP Password *</label>
                <input
                  required
                  type="password"
                  value={provSapPass}
                  onChange={(e) => setProvSapPass(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProvisionAlloc(null)}
                  className="px-3 py-1.5 text-xs bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingProv}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
                >
                  {submittingProv ? 'Activating...' : 'Confirm & Activate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
