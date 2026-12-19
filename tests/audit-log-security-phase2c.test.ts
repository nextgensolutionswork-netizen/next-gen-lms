import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { computeFinancialReport, type FinancialReportPaymentRow } from '@/lib/services/financial-reports-service';

describe('Phase 2C — Audit Log Security & Deterministic Report Pagination', () => {
  it('hardened RLS migration blocks direct client INSERT/UPDATE/DELETE on audit_logs and derives actor from auth.uid()', () => {
    const sqlPath = path.join(
      process.cwd(),
      'supabase/migrations/20261219120000_harden_financial_rls_and_audit_logs.sql'
    );
    const sql = fs.readFileSync(sqlPath, 'utf8');

    // Drops overly broad public/authenticated direct INSERT policies
    expect(sql).toContain('DROP POLICY IF EXISTS "Anyone can insert audit logs" ON public.audit_logs;');
    expect(sql).toContain('REVOKE INSERT, UPDATE, DELETE ON public.audit_logs FROM anon, authenticated;');

    // Trusted SECURITY DEFINER function derives actor strictly from auth.uid()
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.record_trusted_audit_log');
    expect(sql).toContain('v_actor_id := auth.uid();');
    expect(sql).toContain('IF v_actor_id IS NULL THEN');
    expect(sql).toContain("v_actor_role NOT IN ('super_admin', 'admin', 'accountant')");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.record_trusted_audit_log(text, text, text, jsonb) FROM PUBLIC, anon;');

    // No active FOR ALL or DELETE policy granted on financial retention tables
    const activeSql = sql
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n');
    expect(activeSql).not.toMatch(/CREATE POLICY\s+"[^"]+"\s+ON\s+public\.(payments|receipts|student_fee_accounts)\s+FOR\s+(ALL|DELETE)/i);
  });

  it('produces zero duplicate or skipped rows across all pages for 1,050 same-date transactions', () => {
    const rows: FinancialReportPaymentRow[] = Array.from({ length: 1050 }, (_, i) => ({
      id: `tx-${String(i + 1).padStart(4, '0')}`,
      student_id: `stu-${i + 1}`,
      amount: 1000,
      payment_date: '2026-12-19',
      payment_mode: 'UPI',
      status: 'Approved',
      verification_status: 'Verified',
      institute_name: 'MyERP Hub',
    }));

    const seen = new Set<string>();
    const pageSize = 100;
    const totalPages = Math.ceil(rows.length / pageSize);
    for (let page = 1; page <= totalPages; page++) {
      const rep = computeFinancialReport(rows, [], [], { page, pageSize });
      expect(rep.totals.totalPaymentsCount).toBe(1050);
      expect(rep.totals.verifiedCollections).toBe(1_050_000);
      for (const tx of rep.transactions) {
        expect(seen.has(tx.id)).toBe(false);
        seen.add(tx.id);
      }
    }
    expect(seen.size).toBe(1050);
  });
});
