# DATABASE ROLLBACK PLAN (PHASE 1 REMEDIATION)

## 1. Rollback for `20261217100000_phase1_security_remediation.sql`
```sql
BEGIN;

GRANT EXECUTE ON FUNCTION public.query_fee_approval_payments(text, text[], jsonb) TO authenticated;

DROP POLICY IF EXISTS "Placement staff manage all enrollments" ON public.placement_enrollments;
CREATE POLICY "Placement staff manage all enrollments"
  ON public.placement_enrollments
  FOR ALL
  USING ((auth.jwt() ->> 'role'::text) = ANY (ARRAY['super_admin'::text, 'admin'::text, 'placement_coordinator'::text]));

NOTIFY pgrst, 'reload schema';
COMMIT;
```

## 2. Rollback for `20261217100100_remediate_missing_admission_institutes.sql`
```sql
BEGIN;

UPDATE public.admissions
SET institute_id = NULL, institute_name = NULL
WHERE id IN (
  '4e47c899-011f-4dd4-8d06-538bae25947d',
  '73828a0a-bf66-4867-b08d-eb9de3f5b7da',
  '411892a7-da18-4d5e-8918-3ef774f8392c',
  'c72c5a82-f5d0-431c-aad8-3c6aae506d5d'
);

COMMIT;
```
