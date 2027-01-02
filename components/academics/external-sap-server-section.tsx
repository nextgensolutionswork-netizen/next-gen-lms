'use client';

import * as React from 'react';
import {
  Server,
  Search,
  Eye,
  EyeOff,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Clock,
  XCircle,
  Copy,
  Check,
  Download,
  Upload,
  FileSpreadsheet,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { PhoneInput } from '@/components/ui/phone-input';
import { FileUpload } from '@/components/ui/file-upload';
import { BankAccountSearchableDropdown } from '@/components/ui/bank-account-searchable-dropdown';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import {
  addCalendarMonthsYmd,
  calculateServerFeeAmount,
  SAP_SERVER_PRICING,
  SAP_SERVER_VALIDITY_OPTIONS,
  type SapServerTypeCode,
} from '@/lib/utils/payment-categories';
import { getTodayInInstituteTimezone } from '@/lib/utils/schedule-date';
import {
  detectSapModuleFromSystemName,
  getActiveSystemsByServerType,
} from '@/lib/utils/sap-server-catalog';
import {
  generateSecureSapPassword,
  generateUniqueSapUserId,
} from '@/lib/services/sap-entitlement-service';
import { DEFAULT_COUNTRY, getCanonicalPhoneDigits, validatePhoneNumber } from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';
import { exportToCSV, formatDate } from '@/lib/utils/formatters';
import type { SapServerSystem, UserRole } from '@/types';
import type { ExternalSapServerRecord } from '@/lib/services/external-sap-server-service';

const PAYMENT_MODES = [
  'UPI',
  'Bank Transfer',
  'Net Banking',
  'Credit Card',
  'Debit Card',
  'Payment Gateway',
  'Card',
  'Cheque',
  'Cash',
  'Other',
] as const;

interface ExternalSapServerModalProps {
  isOpen: boolean;
  onClose: () => void;
  systems: SapServerSystem[];
  existingRecords?: ExternalSapServerRecord[];
  userRole: UserRole | null | undefined;
  onCreated: (record: ExternalSapServerRecord) => void;
}

export function ExternalSapServerModal({
  isOpen,
  onClose,
  systems,
  existingRecords = [],
  userRole,
  onCreated,
}: ExternalSapServerModalProps) {
  // Contact details (standalone external student — no personal/batch/consultant fields)
  const [studentName, setStudentName] = React.useState('');
  const [countryCode, setCountryCode] = React.useState(DEFAULT_COUNTRY.dialCode);
  const [phone, setPhone] = React.useState('');
  const [phoneError, setPhoneError] = React.useState<string | null>(null);
  const [email, setEmail] = React.useState('');

  // Server allocation details (Screenshot 1)
  const [serverType, setServerType] = React.useState<SapServerTypeCode>('SAP_S4HANA');
  const [systemId, setSystemId] = React.useState('');
  const [sapClient, setSapClient] = React.useState('800');
  const [serverHost, setServerHost] = React.useState('183.82.125.202');
  const [instanceNumber, setInstanceNumber] = React.useState('');
  const [sid, setSid] = React.useState('A4H');
  const [sapUserId, setSapUserId] = React.useState('');
  const [sapPassword, setSapPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [startDate, setStartDate] = React.useState(() => getTodayInInstituteTimezone());
  const [validityMonths, setValidityMonths] = React.useState<number>(1);
  const [provisioningRef, setProvisioningRef] = React.useState('');

  // Fee, Payment & Bank Reconciliation
  const [serverFee, setServerFee] = React.useState<string>(() =>
    String(calculateServerFeeAmount('SAP_S4HANA', 1))
  );
  const [includeCardCharges, setIncludeCardCharges] = React.useState(false);
  const [paymentMode, setPaymentMode] = React.useState<string>('UPI');
  const [amountPaid, setAmountPaid] = React.useState<string>(() =>
    String(calculateServerFeeAmount('SAP_S4HANA', 1))
  );
  const [paymentDate, setPaymentDate] = React.useState(() => getTodayInInstituteTimezone());
  const [transactionRef, setTransactionRef] = React.useState('');
  const [bankProfileId, setBankProfileId] = React.useState('');
  const [bankName, setBankName] = React.useState('');
  const [bankAccountName, setBankAccountName] = React.useState('');
  const [bankAccountId, setBankAccountId] = React.useState('');
  const [bankUpiDetails, setBankUpiDetails] = React.useState('');
  const [proofUrl, setProofUrl] = React.useState('');
  const [proofUploading, setProofUploading] = React.useState(false);
  const [notes, setNotes] = React.useState('');

  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [remoteMatch, setRemoteMatch] = React.useState<{
    source: string;
    id: string;
    student_name: string;
    email: string;
    phone: string;
    server_type: SapServerTypeCode;
    system_id: string;
    system_name: string;
    client_number: string;
    sap_user_id: string;
    valid_to: string;
    status: string;
  } | null>(null);
  const [checkingPhone, setCheckingPhone] = React.useState(false);
  const lastMatchedRecordIdRef = React.useRef<string | null>(null);

  const phoneValidation = React.useMemo(
    () => (phone.trim() ? validatePhoneNumber(countryCode, phone, 'Mobile number') : { isValid: false, normalized: '' }),
    [countryCode, phone]
  );

  const localMatch = React.useMemo(() => {
    const rawDigits = phone.replace(/\D/g, '');
    if (rawDigits.length < 10) return null;
    const enteredLast10 = rawDigits.slice(-10);
    const matches = existingRecords.filter((r) => {
      const recDigits = getCanonicalPhoneDigits(r.country_code || '+91', r.phone).slice(-10);
      return recDigits.length >= 10 && recDigits === enteredLast10;
    });
    if (matches.length === 0) return null;
    const picked = matches.find((r) => r.status !== 'Rejected') || matches[0];
    return {
      source: 'external_server',
      id: picked.id,
      student_name: picked.student_name,
      email: picked.email,
      phone: picked.phone,
      server_type: picked.server_type,
      system_id: picked.system_id,
      system_name: picked.system_name,
      client_number: picked.client_number,
      sap_user_id: picked.sap_user_id,
      valid_to: picked.valid_to,
      status: picked.status,
    };
  }, [phone, existingRecords]);

  const applyServerFeeForPlan = React.useCallback(
    (nextType: SapServerTypeCode, nextMonths: number) => {
      const nextFee = calculateServerFeeAmount(nextType, nextMonths);
      setServerFee(String(nextFee));
      const chg = includeCardCharges ? Math.round(nextFee * 0.02) : 0;
      setAmountPaid(String(nextFee + chg));
    },
    [includeCardCharges]
  );

  React.useEffect(() => {
    const rawDigits = phone.replace(/\D/g, '');
    if (!isOpen || localMatch || rawDigits.length < 10) {
      const resetTimer = window.setTimeout(() => {
        setRemoteMatch(null);
        setCheckingPhone(false);
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }

    let cancelled = false;
    const loadingTimer = window.setTimeout(() => {
      if (!cancelled) setCheckingPhone(true);
    }, 0);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/academics/external-sap-servers?phone=${encodeURIComponent(rawDigits.slice(-10))}`,
          { credentials: 'same-origin', cache: 'no-store' }
        );
        const data = await res.json().catch(() => ({}));
        if (!cancelled) {
          setRemoteMatch(res.ok && data.success && data.match ? data.match : null);
        }
      } catch {
        if (!cancelled) setRemoteMatch(null);
      } finally {
        if (!cancelled) setCheckingPhone(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(loadingTimer);
      clearTimeout(timer);
    };
  }, [isOpen, phone, localMatch]);

  const existingMatch = localMatch || remoteMatch;

  React.useEffect(() => {
    if (!existingMatch) {
      lastMatchedRecordIdRef.current = null;
      return;
    }
    if (lastMatchedRecordIdRef.current === existingMatch.id) return;
    lastMatchedRecordIdRef.current = existingMatch.id;

    const timer = window.setTimeout(() => {
      if (existingMatch.student_name) setStudentName(existingMatch.student_name);
      if (existingMatch.email) setEmail(existingMatch.email);
      if (existingMatch.system_id) {
        setServerType(existingMatch.server_type);
        setSystemId(existingMatch.system_id);
        if (existingMatch.client_number) setSapClient(existingMatch.client_number);
        applyServerFeeForPlan(existingMatch.server_type, validityMonths);
      }
      if (existingMatch.sap_user_id) setSapUserId(existingMatch.sap_user_id);

      const today = getTodayInInstituteTimezone();
      let renewalStart = today;
      if (existingMatch.valid_to && existingMatch.valid_to >= today) {
        const dt = new Date(`${existingMatch.valid_to}T00:00:00Z`);
        dt.setUTCDate(dt.getUTCDate() + 1);
        renewalStart = dt.toISOString().slice(0, 10);
      }
      setStartDate(renewalStart);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [existingMatch, validityMonths, applyServerFeeForPlan]);

  const authorizedBankAccounts = React.useMemo(
    () => getAuthorizedBankAccounts(userRole || 'onboarding_team', { includePending: false }),
    [userRole]
  );

  const filteredSystems = React.useMemo(
    () => getActiveSystemsByServerType(systems, serverType),
    [systems, serverType]
  );

  const selectedSystem = React.useMemo(
    () => systems.find((s) => s.id === systemId) || filteredSystems[0] || null,
    [systems, systemId, filteredSystems]
  );

  const calculatedExpiryDate = React.useMemo(
    () => addCalendarMonthsYmd(startDate, validityMonths),
    [startDate, validityMonths]
  );

  const numericFee = Math.max(0, Number(serverFee) || 0);
  const chargesAmount = includeCardCharges ? Math.round(numericFee * 0.02) : 0;

  // Reset form when modal opens
  React.useEffect(() => {
    if (!isOpen) return;
    const today = getTodayInInstituteTimezone();
    const initialSystems = getActiveSystemsByServerType(systems, 'SAP_S4HANA');
    const firstSys = initialSystems[0] || systems[0] || null;
    const defaultFee = calculateServerFeeAmount('SAP_S4HANA', 1);

    const resetTimer = window.setTimeout(() => {
      setStudentName('');
      setCountryCode(DEFAULT_COUNTRY.dialCode);
      setPhone('');
      setPhoneError(null);
      setEmail('');
      setServerType('SAP_S4HANA');
      setSystemId(firstSys?.id || '');
      setSapClient(firstSys?.default_client || '800');
      setServerHost('183.82.125.202');
      setInstanceNumber(firstSys?.instance_number || '');
    setSid('A4H');
    setSapUserId('');
    setSapPassword('sap123');
    setShowPassword(false);
    setStartDate(today);
    setValidityMonths(1);
    setProvisioningRef('');
    setServerFee(String(defaultFee));
    setIncludeCardCharges(false);
    setPaymentMode('UPI');
    setAmountPaid(String(defaultFee));
    setPaymentDate(today);
    setTransactionRef('');
    setBankProfileId('');
    setBankName('');
    setBankAccountName('');
    setBankAccountId('');
    setBankUpiDetails('');
    setProofUrl('');
      setNotes('');
      setSubmitError(null);
    }, 0);
    return () => window.clearTimeout(resetTimer);
  }, [isOpen, systems]);

  // Update system list & default fee when serverType or validityMonths changes

  const handleServerTypeChange = (nextType: SapServerTypeCode, nextMonths: number = validityMonths) => {
    setServerType(nextType);
    setValidityMonths(nextMonths);
    const matching = getActiveSystemsByServerType(systems, nextType);
    const nextSys = matching[0] || null;
    setSystemId(nextSys?.id || '');
    if (nextSys?.default_client) setSapClient(nextSys.default_client);
    setInstanceNumber(nextSys?.instance_number || '');
    setSid(nextType === 'SAP_ECC' ? 'NSP' : 'A4H');
    applyServerFeeForPlan(nextType, nextMonths);
  };

  const handleValidityChange = (nextMonths: number) => {
    setValidityMonths(nextMonths);
    applyServerFeeForPlan(serverType, nextMonths);
  };

  const handleSystemChange = (nextSysId: string) => {
    setSystemId(nextSysId);
    const sys = systems.find((s) => s.id === nextSysId);
    if (sys?.default_client) setSapClient(sys.default_client);
    if (sys?.instance_number !== undefined) setInstanceNumber(sys.instance_number || '');
    setSid(serverType === 'SAP_ECC' ? 'NSP' : 'A4H');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!studentName.trim()) {
      setSubmitError('Student Name is required.');
      return;
    }
    const phoneCheck = validatePhoneNumber(countryCode, phone, 'Mobile number');
    if (!phoneCheck.isValid) {
      setPhoneError(phoneCheck.error || 'Enter a valid mobile number.');
      setSubmitError(phoneCheck.error || 'Enter a valid mobile number.');
      return;
    }
    if (!email.trim() || !validateEmailAddress(email).isValid) {
      setSubmitError('Please enter a valid email address.');
      return;
    }
    if (!systemId) {
      setSubmitError('Please select an SAP System.');
      return;
    }
    if (!sapClient.trim() || !sapUserId.trim() || !sapPassword.trim()) {
      setSubmitError('SAP Client, SAP User ID, and SAP Password are required.');
      return;
    }
    if (numericFee <= 0) {
      setSubmitError('Server Fee must be greater than 0.');
      return;
    }
    const numericPaid = Math.max(0, Number(amountPaid) || 0);
    if (numericPaid <= 0) {
      setSubmitError('Amount Paid must be greater than 0.');
      return;
    }
    if (paymentMode !== 'Cash') {
      if (!transactionRef.trim()) {
        setSubmitError('UTR / Transaction Reference is required for non-cash payments.');
        return;
      }
      if (!bankAccountName.trim() || !bankName.trim()) {
        setSubmitError('Please select or enter the Receiving Bank Account details.');
        return;
      }
      if (!proofUrl.trim()) {
        setSubmitError('Payment Proof / Screenshot is required for non-cash payments.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/academics/external-sap-servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          student_name: studentName.trim(),
          country_code: countryCode,
          phone: phone.trim(),
          email: email.trim(),
          server_type: serverType,
          system_id: systemId,
          system_name: selectedSystem?.system_name || serverType,
          server_host: serverHost.trim() || undefined,
          instance_number: instanceNumber.trim() || undefined,
          sid: sid.trim() || undefined,
          client_number: sapClient.trim(),
          sap_user_id: sapUserId.trim(),
          sap_password: sapPassword.trim(),
          activation_date: startDate,
          validity_months: validityMonths,
          provisioning_reference: '',
          course_fee: numericFee,
          discount: 0,
          charges: chargesAmount,
          payment_mode: paymentMode,
          amount_paid: numericPaid,
          payment_date: paymentDate,
          transaction_reference: transactionRef.trim() || undefined,
          our_bank_profile_id: bankProfileId === 'custom' ? undefined : bankProfileId || undefined,
          our_bank_name: bankName.trim() || undefined,
          our_bank_account_name: bankAccountName.trim() || undefined,
          our_bank_account_id: bankAccountId.trim() || undefined,
          our_upi_details: bankUpiDetails.trim() || undefined,
          payment_proof_url: proofUrl.trim() || undefined,
          payment_notes: existingMatch
            ? `[Renewal of ${existingMatch.sap_user_id}]${notes.trim() ? ` ${notes.trim()}` : ''}`
            : notes.trim() || undefined,
          is_renewal: Boolean(existingMatch),
          renewed_from_id: existingMatch?.id || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || `Failed to save external SAP server (HTTP ${res.status}).`);
      }
      onCreated(data.record);
      onClose();
    } catch (err: any) {
      setSubmitError(err?.message || 'Unable to create external SAP server record.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="New External SAP Server Access"
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-5 text-xs">
        {submitError && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {/* Section 1: Contact Details */}
        <div className="space-y-3 p-3.5 rounded-xl bg-slate-50/70 border border-slate-200">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            1. Student Contact Details (Server-Only)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Input
              label="Student Name *"
              placeholder="e.g. Rajesh Kumar"
              value={studentName}
              onChange={(e) => setStudentName(e.target.value)}
              required
            />
            <PhoneInput
              label="Mobile Number"
              countryCode={countryCode}
              onCountryCodeChange={(c) => {
                setCountryCode(c);
                setPhoneError(null);
              }}
              phoneNumber={phone}
              onPhoneNumberChange={(v) => {
                setPhone(v);
                setPhoneError(null);
              }}
              error={phoneError || undefined}
              required
              placeholder="98765 43210"
            />
            <Input
              label="Email Address *"
              type="email"
              placeholder="student@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          {existingMatch ? (
            <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Badge variant="info">Renewal Mode</Badge>
                  <span>
                    Existing {existingMatch.source === 'student' ? 'student' : 'external server'} found for{' '}
                    {existingMatch.student_name}
                  </span>
                </div>
                <p className="text-[11px] text-indigo-700">
                  {existingMatch.sap_user_id ? (
                    <>
                      SAP User: <span className="font-mono font-semibold">{existingMatch.sap_user_id}</span> •{' '}
                    </>
                  ) : null}
                  {existingMatch.system_name ? `${existingMatch.system_name} • ` : ''}
                  {existingMatch.valid_to ? `Valid until ${formatDate(existingMatch.valid_to)} • ` : ''}
                  {existingMatch.status}
                </p>
              </div>
              <span className="text-[11px] font-semibold text-indigo-700 shrink-0">
                Details auto-filled for renewal
              </span>
            </div>
          ) : checkingPhone ? (
            <div className="text-[11px] text-slate-500 font-medium">
              Checking existing records for this mobile number...
            </div>
          ) : phoneValidation.isValid ? (
            <div className="flex items-center gap-2 text-[11px] text-emerald-700 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              <span>New mobile number — will be created as a New External SAP Server Access.</span>
            </div>
          ) : null}
        </div>

        {/* Section 2: SAP Server Allocation (Screenshot 1 fields) */}
        <div className="space-y-3 p-3.5 rounded-xl bg-slate-50/70 border border-slate-200">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            2. SAP Server Allocation
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
                Server Type <span className="text-rose-500">*</span>
              </label>
              <select
                value={serverType}
                onChange={(e) => handleServerTypeChange(e.target.value as SapServerTypeCode)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
              >
                <option value="SAP_S4HANA">SAP S/4HANA</option>
                <option value="SAP_ECC">SAP ECC</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
                SAP System <span className="text-rose-500">*</span>
              </label>
              <select
                value={systemId}
                onChange={(e) => handleSystemChange(e.target.value)}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
              >
                {filteredSystems.length === 0 ? (
                  <option value="">No active systems for this type</option>
                ) : (
                  filteredSystems.map((sys) => (
                    <option key={sys.id} value={sys.id}>
                      {sys.system_name} ({sys.sid})
                    </option>
                  ))
                )}
              </select>
              {selectedSystem && (
                <span className="inline-block mt-1 text-[10px] font-semibold text-indigo-700">
                  Module: {detectSapModuleFromSystemName(selectedSystem.system_name)}
                </span>
              )}
            </div>

            <Input
              label="SAP Client *"
              value={sapClient}
              onChange={(e) => setSapClient(e.target.value)}
              placeholder="800"
              required
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Input
              label="Application Server"
              value={serverHost}
              onChange={(e) => setServerHost(e.target.value)}
              placeholder="e.g. 183.82.125.202"
            />
            <Input
              label="Instance No"
              value={instanceNumber}
              onChange={(e) => setInstanceNumber(e.target.value)}
              placeholder="e.g. 44"
            />
            <Input
              label="System ID"
              value={sid}
              onChange={(e) => setSid(e.target.value)}
              placeholder="e.g. NSP"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input
              label="SAP User ID *"
              value={sapUserId}
              onChange={(e) => setSapUserId(e.target.value)}
              required
            />
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
                SAP Password <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={sapPassword}
                  readOnly
                  className="w-full h-9 rounded-lg border border-slate-300 bg-slate-100 pl-3 pr-9 text-xs text-slate-700 cursor-not-allowed"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((p) => !p)}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Input
              label="Activation Date *"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
                Validity <span className="text-rose-500">*</span>
              </label>
              <select
                value={validityMonths}
                onChange={(e) => handleValidityChange(Number(e.target.value))}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
              >
                {SAP_SERVER_VALIDITY_OPTIONS.map((opt) => {
                  const price = SAP_SERVER_PRICING[serverType].pricingByMonths[opt];
                  const label = opt === 12 ? '1 Year' : `${opt} Month${opt > 1 ? 's' : ''}`;
                  return (
                    <option key={opt} value={opt}>
                      {label} - ₹{price.toLocaleString('en-IN')}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
                Calculated Expiry Date
              </label>
              <div className="h-9 flex items-center px-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono font-semibold">
                {calculatedExpiryDate} ({validityMonths} Month{validityMonths > 1 ? 's' : ''})
              </div>
            </div>
          </div>
        </div>

        {/* Section 3: Fee, Payment & Bank Reconciliation */}
        <div className="space-y-3 p-3.5 rounded-xl bg-slate-50/70 border border-slate-200">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
            3. Server Fee, Payment & Bank Reconciliation
          </h3>

          <Input
            label="Server Fee (₹) *"
            type="number"
            min="1"
            value={serverFee}
            readOnly
            className="bg-slate-100 text-slate-700 cursor-not-allowed"
            required
          />

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeCardCharges}
              onChange={(e) => {
                const checked = e.target.checked;
                setIncludeCardCharges(checked);
                const chg = checked ? Math.round(numericFee * 0.02) : 0;
                setAmountPaid(String(numericFee + chg));
              }}
              className="rounded border-slate-300"
            />
            <span>Add 2% Credit Card / Payment Gateway Charges (₹{chargesAmount.toLocaleString('en-IN')})</span>
          </label>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
                Payment Mode <span className="text-rose-500">*</span>
              </label>
              <select
                value={paymentMode}
                onChange={(e) => {
                  const nextMode = e.target.value;
                  setPaymentMode(nextMode);
                  if (nextMode === 'Credit Card') {
                    setIncludeCardCharges(true);
                    setAmountPaid(String(numericFee + Math.round(numericFee * 0.02)));
                  }
                }}
                className="w-full h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
              >
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Amount Paid (₹) *"
              type="number"
              min="1"
              value={String(numericFee + chargesAmount)}
              readOnly
              className="bg-slate-100 text-slate-700 cursor-not-allowed"
              required
            />
            <Input
              label="Payment Date *"
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              required
            />
          </div>

          {paymentMode !== 'Cash' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Input
                  label="UTR / Transaction Reference *"
                  placeholder="e.g. 609283746512"
                  value={transactionRef}
                  onChange={(e) => setTransactionRef(e.target.value)}
                  required
                />
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
                    Receiving Bank Account <span className="text-rose-500">*</span>
                  </label>
                  <BankAccountSearchableDropdown
                    accounts={authorizedBankAccounts}
                    selectedId={bankProfileId}
                    mode="fee-collection"
                    allowCustom={true}
                    placeholder="Search & select institute receiving bank account..."
                    onSelect={(acc) => {
                      if (acc === 'custom') {
                        setBankProfileId('custom');
                      } else {
                        setBankProfileId(acc.id);
                        setBankName(acc.bank_name);
                        setBankAccountName(acc.account_holder_name);
                        setBankAccountId(acc.account_number);
                        setBankUpiDetails(acc.upi_id || '');
                      }
                    }}
                  />
                </div>
              </div>

              {(bankProfileId === 'custom' || bankAccountName) && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-2.5 rounded-lg bg-blue-50/70 border border-blue-200">
                  <Input
                    label="Our Bank Name *"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    disabled={bankProfileId !== 'custom' && Boolean(bankProfileId)}
                  />
                  <Input
                    label="Account Holder *"
                    value={bankAccountName}
                    onChange={(e) => setBankAccountName(e.target.value)}
                    disabled={bankProfileId !== 'custom' && Boolean(bankProfileId)}
                  />
                  <Input
                    label="Account Number"
                    value={bankAccountId}
                    onChange={(e) => setBankAccountId(e.target.value)}
                    disabled={bankProfileId !== 'custom' && Boolean(bankProfileId)}
                  />
                  <Input
                    label="UPI ID"
                    value={bankUpiDetails}
                    onChange={(e) => setBankUpiDetails(e.target.value)}
                    disabled={bankProfileId !== 'custom' && Boolean(bankProfileId)}
                  />
                </div>
              )}

              <FileUpload
                bucket="payment-proofs"
                label="Payment Proof / Screenshot *"
                value={proofUrl}
                onChange={setProofUrl}
                onUploadingChange={setProofUploading}
              />
            </>
          )}

          <Input
            label="Payment Remarks / Notes"
            placeholder="Optional notes for Accounts & Finance verification..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="sap" size="sm" disabled={submitting || proofUploading}>
            {submitting
              ? 'Submitting to Finance...'
              : existingMatch
                ? 'Submit Renewal Server Access'
                : 'Submit External Server Access'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface ExternalSapServerTableProps {
  records: ExternalSapServerRecord[];
  systems?: SapServerSystem[];
  isLoading: boolean;
  canReveal: boolean;
  canImport?: boolean;
  onRefresh: () => void;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function ExternalSapServerTable({
  records,
  systems = [],
  isLoading,
  canReveal,
  canImport = false,
  onRefresh,
}: ExternalSapServerTableProps) {
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'All' | 'Pending Finance Approval' | 'Active' | 'Rejected'>('All');
  const [revealedPasswords, setRevealedPasswords] = React.useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [isImportOpen, setIsImportOpen] = React.useState(false);
  const [csvText, setCsvText] = React.useState('');
  const [importFileName, setImportFileName] = React.useState<string | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [importSummary, setImportSummary] = React.useState<{
    imported: number;
    failed: { row: number; error: string }[];
  } | null>(null);
  const [importError, setImportError] = React.useState<string | null>(null);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter !== 'All' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.student_name.toLowerCase().includes(q) ||
        r.phone.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.sap_user_id.toLowerCase().includes(q) ||
        r.system_name.toLowerCase().includes(q) ||
        r.provisioning_reference.toLowerCase().includes(q) ||
        (r.transaction_reference || '').toLowerCase().includes(q)
      );
    });
  }, [records, search, statusFilter]);

  const handleReveal = async (id: string) => {
    if (revealedPasswords[id]) {
      setRevealedPasswords((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      return;
    }
    try {
      const res = await fetch('/api/academics/external-sap-servers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ id, action: 'reveal_credentials' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.sap_password) {
        setRevealedPasswords((prev) => ({ ...prev, [id]: data.sap_password }));
      }
    } catch {
      // ignore
    }
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleExportCsv = () => {
    const rows = filtered.map((r) => ({
      'Student Name': r.student_name,
      'Country Code': r.country_code,
      'Phone': r.phone,
      'Email': r.email,
      'Server Type': r.server_type,
      'System Name': r.system_name,
      'Client Number': r.client_number,
      'SAP User ID': r.sap_user_id,
      'Provisioning Reference': r.provisioning_reference,
      'Activation Date': r.activation_date,
      'Valid To': r.valid_to,
      'Validity Months': r.validity_months,
      'Server Fee': r.course_fee,
      'Amount Paid': r.amount_paid,
      'Payment Mode': r.payment_mode,
      'Transaction Reference': r.transaction_reference || '',
      'Payment Date': r.payment_date,
      'Bank Name': r.our_bank_name || '',
      'Bank Account Name': r.our_bank_account_name || '',
      'Status': r.status,
    }));
    exportToCSV(`external_sap_servers_${new Date().toISOString().slice(0, 10)}`, rows);
  };

  const handleDownloadSampleCsv = () => {
    const today = getTodayInInstituteTimezone();
    const sampleRows = [
      {
        student_name: 'Ravi Kumar',
        country_code: '+91',
        phone: '9876543210',
        email: 'ravi.kumar@example.com',
        server_type: 'SAP_S4HANA',
        system_name: systems[0]?.system_name || 'SAP S/4HANA 2023',
        client_number: '800',
        sap_user_id: 'S4EXT001',
        sap_password: 'SapUser#2026',
        activation_date: today,
        validity_months: 1,
        provisioning_reference: 'SU01-EXT-2026-001',
        course_fee: 1000,
        amount_paid: 1000,
        payment_mode: 'Cash',
        transaction_reference: '',
        payment_date: today,
        our_bank_name: '',
        our_bank_account_id: '',
        payment_proof_url: '',
      },
    ];
    exportToCSV('external_sap_servers_sample', sampleRows);
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    setImportError(null);
    setImportSummary(null);
    const text = await file.text();
    setCsvText(text);
  };

  const handleRunImport = async () => {
    setImportError(null);
    setImportSummary(null);
    const matrix = parseCsvRows(csvText);
    if (matrix.length < 2) {
      setImportError('Please provide a CSV with a header row and at least one data row.');
      return;
    }

    const headers = matrix[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    const dataRows = matrix.slice(1);
    const today = getTodayInInstituteTimezone();
    let imported = 0;
    const failed: { row: number; error: string }[] = [];

    setImporting(true);
    try {
      for (let idx = 0; idx < dataRows.length; idx++) {
        const values = dataRows[idx];
        const obj: Record<string, string> = {};
        headers.forEach((h, colIdx) => {
          obj[h] = values[colIdx] ?? '';
        });

        const rawType = (obj.server_type || 'SAP_S4HANA').toUpperCase();
        const resolvedType: SapServerTypeCode = rawType.includes('ECC') ? 'SAP_ECC' : 'SAP_S4HANA';
        const validity = Number(obj.validity_months) || 1;
        const activePool = getActiveSystemsByServerType(systems, resolvedType);
        const matchedSys =
          systems.find(
            (s) =>
              s.system_name.toLowerCase() === (obj.system_name || '').toLowerCase() ||
              s.sid.toLowerCase() === (obj.system_name || '').toLowerCase()
          ) || activePool[0] || systems[0];

        const fallbackFee = (() => {
          try {
            return calculateServerFeeAmount(resolvedType, validity);
          } catch {
            return 1000;
          }
        })();
        const fee = Number(obj.course_fee || obj.server_fee) || fallbackFee;
        const paid = Number(obj.amount_paid) || fee;

        const payload = {
          student_name: obj.student_name || '',
          country_code: obj.country_code || '+91',
          phone: obj.phone || '',
          email: obj.email || '',
          server_type: resolvedType,
          system_id: obj.system_id || matchedSys?.id || '',
          system_name: obj.system_name || matchedSys?.system_name || resolvedType,
          client_number: obj.client_number || matchedSys?.default_client || '800',
          sap_user_id: obj.sap_user_id || '',
          sap_password: obj.sap_password || generateSecureSapPassword(),
          activation_date: obj.activation_date || today,
          validity_months: validity,
          provisioning_reference: obj.provisioning_reference || '',
          course_fee: fee,
          discount: 0,
          charges: 0,
          amount_paid: paid,
          payment_mode: obj.payment_mode || 'Cash',
          transaction_reference: obj.transaction_reference || undefined,
          payment_date: obj.payment_date || obj.activation_date || today,
          our_bank_name: obj.our_bank_name || undefined,
          our_bank_account_id: obj.our_bank_account_id || undefined,
          payment_proof_url: obj.payment_proof_url || undefined,
        };

        try {
          const res = await fetch('/api/academics/external-sap-servers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.success) {
            failed.push({ row: idx + 2, error: data.error || `HTTP ${res.status}` });
          } else {
            imported++;
          }
        } catch (err: any) {
          failed.push({ row: idx + 2, error: err?.message || 'Network error' });
        }
      }

      setImportSummary({ imported, failed });
      if (imported > 0) {
        onRefresh();
      }
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <div className="relative w-full lg:w-80">
            <Search className="h-4 w-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search external student, phone, SAP user ID, UTR..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-1.5 overflow-x-auto">
              {(['All', 'Pending Finance Approval', 'Active', 'Rejected'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${statusFilter === tab
                    ? 'bg-[#0A6ED1] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                >
                  {tab}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportCsv}
                disabled={filtered.length === 0}
                className="text-xs flex items-center gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </Button>
              {canImport && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setCsvText('');
                    setImportFileName(null);
                    setImportError(null);
                    setImportSummary(null);
                    setIsImportOpen(true);
                  }}
                  className="text-xs flex items-center gap-1.5"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import CSV</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Loading external SAP server records...
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-12 text-center">
              <Server className="h-10 w-10 text-slate-300 mx-auto mb-2" />
              <p className="text-xs text-slate-500 italic">
                No external / standalone SAP server records found.
              </p>
              <Button variant="outline" size="sm" className="mt-3" onClick={onRefresh}>
                Refresh
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 px-4">External Student</th>
                    <th className="py-3 px-4">System &amp; Module</th>
                    <th className="py-3 px-4">Credentials</th>
                    <th className="py-3 px-4">Validity</th>
                    <th className="py-3 px-4">Fee &amp; Bank</th>
                    <th className="py-3 px-4">Finance Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filtered.map((rec) => {
                    const revealed = revealedPasswords[rec.id];
                    return (
                      <tr key={rec.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                            <span>{rec.student_name}</span>
                            {rec.is_renewal && (
                              <Badge variant="info" className="text-[10px] px-1.5 py-0">
                                Renewal
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">{rec.phone}</div>
                          <div className="text-[11px] text-slate-400">{rec.email}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-800">{rec.system_name}</div>
                          <div className="text-[11px] text-slate-500">
                            Client {rec.client_number} • {rec.server_type === 'SAP_S4HANA' ? 'S/4HANA' : 'ECC'} • Ref: {rec.provisioning_reference}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 font-mono text-[11px]">
                            <span className="font-semibold text-slate-800">{rec.sap_user_id}</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(rec.id, rec.sap_user_id)}
                              className="text-slate-400 hover:text-slate-600"
                              title="Copy User ID"
                            >
                              {copiedId === rec.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                            </button>
                          </div>
                          {canReveal && (
                            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500 font-mono">
                              <span>{revealed || '••••••••••••'}</span>
                              <button
                                type="button"
                                onClick={() => void handleReveal(rec.id)}
                                className="text-blue-600 hover:text-blue-700"
                                title={revealed ? 'Hide password' : 'Reveal password'}
                              >
                                {revealed ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-800">
                            {formatDate(rec.activation_date)} → {formatDate(rec.valid_to)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {rec.validity_months} Month{rec.validity_months > 1 ? 's' : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">
                            ₹{rec.amount_paid.toLocaleString('en-IN')}{' '}
                            <span className="font-normal text-slate-500">({rec.payment_mode})</span>
                          </div>
                          {rec.transaction_reference && (
                            <div className="text-[11px] text-slate-500">UTR: {rec.transaction_reference}</div>
                          )}
                          {rec.our_bank_account_name && (
                            <div className="text-[11px] text-slate-400">
                              {rec.our_bank_account_name} ({rec.our_bank_name})
                            </div>
                          )}
                          {rec.payment_proof_url && (
                            <a
                              href={rec.payment_proof_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline mt-0.5"
                            >
                              <span>Proof</span>
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {rec.status === 'Active' ? (
                            <Badge variant="success" className="inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Active</span>
                            </Badge>
                          ) : rec.status === 'Rejected' ? (
                            <div>
                              <Badge variant="danger" className="inline-flex items-center gap-1">
                                <XCircle className="h-3 w-3" />
                                <span>Rejected</span>
                              </Badge>
                              {rec.rejection_reason && (
                                <p className="text-[10px] text-rose-600 mt-1">{rec.rejection_reason}</p>
                              )}
                            </div>
                          ) : (
                            <Badge variant="warning" className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              <span>Pending Finance Approval</span>
                            </Badge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Modal
        isOpen={isImportOpen}
        onClose={() => !importing && setIsImportOpen(false)}
        title="Import External SAP Server Access (CSV)"
      >
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-2 text-slate-600">
              <FileSpreadsheet className="h-4 w-4 text-[#0A6ED1]" />
              <span>Upload a CSV file or paste CSV rows below.</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDownloadSampleCsv}
              className="text-xs flex items-center gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Sample CSV</span>
            </Button>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
              Upload CSV File
            </label>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleFileSelected(e)}
              className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-50"
            />
            {importFileName && (
              <p className="text-[11px] text-slate-500 mt-1">Loaded: {importFileName}</p>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 uppercase mb-1">
              CSV Content
            </label>
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Paste CSV rows here..."
              className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]"
            />
          </div>

          {importError && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">
              {importError}
            </div>
          )}

          {importSummary && (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
              <p className="font-semibold text-slate-800">
                Imported: <span className="text-emerald-700">{importSummary.imported}</span> • Failed:{' '}
                <span className="text-rose-600">{importSummary.failed.length}</span>
              </p>
              {importSummary.failed.length > 0 && (
                <ul className="max-h-32 overflow-y-auto space-y-1 text-[11px] text-rose-600">
                  {importSummary.failed.map((f, i) => (
                    <li key={i}>
                      Row {f.row}: {f.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsImportOpen(false)}
              disabled={importing}
            >
              Close
            </Button>
            <Button
              type="button"
              variant="sap"
              size="sm"
              onClick={() => void handleRunImport()}
              disabled={importing || !csvText.trim()}
            >
              {importing ? 'Importing...' : 'Import Records'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
