'use client';

import * as React from 'react';
import { Trash2, AlertTriangle, Loader2, ShieldAlert } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import type { DeletableModuleKey } from '@/lib/auth/super-admin-delete';

export interface DeleteTargetRecord {
  id: string;
  label: string;
  sublabel?: string;
}

interface SuperAdminDeleteModalProps {
  open: boolean;
  onClose: () => void;
  moduleKey: DeletableModuleKey;
  moduleLabel: string;
  targets: DeleteTargetRecord[];
  dependencyWarning?: string;
  onDeleted: (deletedIds: string[]) => void | Promise<void>;
}

export function SuperAdminDeleteModal({
  open,
  onClose,
  moduleKey,
  moduleLabel,
  targets,
  dependencyWarning,
  onDeleted,
}: SuperAdminDeleteModalProps) {
  const { role } = useAuth();
  const toast = useToast();
  const [reason, setReason] = React.useState('');
  const [confirmed, setConfirmed] = React.useState(false);
  const [confirmText, setConfirmText] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [serverWarning, setServerWarning] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setReason('');
      setConfirmed(false);
      setConfirmText('');
      setError(null);
      return;
    }
    if (role !== 'super_admin') return;

    fetch(`/api/admin/delete?moduleKey=${encodeURIComponent(moduleKey)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
      .then((res) => res.json())
      .then((data) => {
        if (data?.success && data.dependencyWarning) {
          setServerWarning(data.dependencyWarning);
        }
      })
      .catch(() => {});
  }, [open, moduleKey, role]);

  if (role !== 'super_admin') {
    return null;
  }

  const isBulk = targets.length > 1;
  const canSubmit =
    !submitting &&
    targets.length > 0 &&
    reason.trim().length >= 3 &&
    confirmed &&
    confirmText.trim().toUpperCase() === 'DELETE';

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setSubmitting(true);
    setError(null);
    try {
      const ids = targets.map((t) => t.id);
      const res = await fetch('/api/admin/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          moduleKey,
          ids,
          reason: reason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Permanent deletion failed.');
      }

      toast.success(
        isBulk ? 'Bulk deletion complete' : 'Record permanently deleted',
        `${data.affectedCount || ids.length} ${moduleLabel} record(s) removed and audited.`
      );
      await onDeleted(ids);
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'Unable to complete permanent deletion.';
      setError(msg);
      toast.error('Deletion failed', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={open}
      onClose={submitting ? () => {} : onClose}
      title={isBulk ? `Bulk Delete ${moduleLabel} (${targets.length})` : `Permanently Delete ${moduleLabel}`}
      description="Super Admin Exclusive Action — Permanent Database Removal & Audit Logging"
    >
      <form onSubmit={handleConfirmDelete} className="space-y-4 text-xs">
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-2.5">
          <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Warning: This action permanently deletes database records.</p>
            <p className="text-rose-800">
              {dependencyWarning ||
                serverWarning ||
                'Linked dependencies and child records may be permanently affected.'}
            </p>
          </div>
        </div>

        {/* Target Record Details */}
        <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-1.5 max-h-40 overflow-y-auto">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Selected {isBulk ? 'Records' : 'Record'}</span>
            <Badge variant="danger" className="text-[10px]">
              {targets.length} item{targets.length === 1 ? '' : 's'}
            </Badge>
          </div>
          {targets.slice(0, 10).map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-2 py-1 border-b border-slate-200/70 last:border-0">
              <div className="min-w-0">
                <p className="font-semibold text-slate-900 truncate">{t.label}</p>
                {t.sublabel && <p className="text-[11px] text-slate-500 truncate">{t.sublabel}</p>}
              </div>
              <span className="font-mono text-[10px] text-slate-400 shrink-0">{t.id.slice(0, 12)}</span>
            </div>
          ))}
          {targets.length > 10 && (
            <p className="text-[11px] text-slate-500 pt-1">
              ...and {targets.length - 10} more record(s)
            </p>
          )}
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1">
            Deletion Reason <span className="text-rose-500">*</span>
          </label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            placeholder="Mandatory: Explain why this record is being permanently deleted..."
            className="w-full text-xs bg-white border border-slate-300 rounded-lg p-2.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
            required
          />
        </div>

        <div className="space-y-2">
          <label className="flex items-start gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
            />
            <span className="text-slate-700">
              I confirm this permanent deletion is authorized and will be recorded in the immutable audit log.
            </span>
          </label>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Type <span className="font-mono text-rose-600">DELETE</span> to confirm
            </label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="DELETE"
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-2 font-mono text-slate-900"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={!canSubmit}
            className="bg-rose-600 hover:bg-rose-700 text-white gap-1.5"
          >
            {submitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Deleting...
              </>
            ) : (
              <>
                <Trash2 className="h-3.5 w-3.5" />
                Permanently Delete
              </>
            )}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
