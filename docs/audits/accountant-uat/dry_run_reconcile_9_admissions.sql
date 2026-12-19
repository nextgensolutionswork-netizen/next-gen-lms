-- ============================================================================
-- DRY-RUN FINANCIAL RECONCILIATION SCRIPT (DO NOT EXECUTE WITHOUT APPROVAL)
-- Purpose: Align payments.amount to match Accountant-verified receipts.amount
--          for the 9 admissions identified in DEF-ACC-001.
-- IMPORTANT: Confirm each amount against actual bank statements first!
-- Wrapped in BEGIN; ... ROLLBACK; so running it makes ZERO persistent changes.
-- ============================================================================

BEGIN;

-- Preview before state
SELECT
  s.admission_number,
  s.full_name,
  r.receipt_number,
  p.id AS payment_id,
  p.amount AS current_payment_amount,
  r.amount AS verified_receipt_amount,
  fa.collected_amount AS fee_account_collected,
  (r.amount - p.amount) AS proposed_delta
FROM public.payments p
JOIN public.receipts r ON r.payment_id = p.id
JOIN public.students s ON s.id = p.student_id
JOIN public.student_fee_accounts fa ON fa.student_id = s.id
WHERE s.admission_number IN (
  'ADM-2026-0158',
  'ADM-2026-0026',
  'ADM-2026-0025',
  'ADM-2026-0122',
  'ADM-2026-0126',
  'ADM-2026-0145',
  'ADM-2026-0047',
  'ADM-2026-0106',
  'ADM-2026-0100'
)
  AND p.amount <> r.amount
ORDER BY s.admission_number, r.receipt_number;

-- Proposed update (DISABLED until bank-statement sign-off and explicit approval):
-- UPDATE public.payments p
-- SET amount = r.amount
-- FROM public.receipts r
-- JOIN public.students s ON s.id = r.student_id
-- WHERE r.payment_id = p.id
--   AND p.amount <> r.amount
--   AND s.admission_number IN (
--     'ADM-2026-0158','ADM-2026-0026','ADM-2026-0025','ADM-2026-0122',
--     'ADM-2026-0126','ADM-2026-0145','ADM-2026-0047','ADM-2026-0106','ADM-2026-0100'
--   );

ROLLBACK;
