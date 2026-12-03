-- Incremental column-level ACL hardening for public.sap_server_allocations.
-- Unapplied until approved: revokes direct PostgREST access to sap_password for all anon/authenticated users
-- while preserving all existing records, RLS policies, and service_role server-side API access.

REVOKE ALL ON public.sap_server_allocations FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id,
  tenant_id,
  institute_id,
  institute_name,
  student_id,
  enrollment_id,
  student_name,
  admission_number,
  course_id,
  course_name,
  system_id,
  system_name,
  server_host,
  sid,
  instance_number,
  client_number,
  sap_user_id,
  server_type,
  is_complimentary,
  entitlement_amount,
  entitlement_months,
  entitlement_key,
  complimentary_consumed,
  activated_at,
  applied_payment_ids,
  provisioning_status,
  sap_provisioned_at,
  provisioning_reference,
  valid_from,
  valid_to,
  status,
  allocated_by,
  created_at,
  updated_at
) ON public.sap_server_allocations TO authenticated;
