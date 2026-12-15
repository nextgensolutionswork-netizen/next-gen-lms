-- Phase 1E.1: Additive SQL Aggregation RPC Proposal (SECURITY INVOKER)
-- Status: Pending isolated staging validation. Do NOT apply directly to production without staging verification.

CREATE OR REPLACE FUNCTION public.get_dashboard_summary_counts(p_tenant_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT jsonb_build_object(
    'students_total', (SELECT count(*) FROM public.students WHERE tenant_id = p_tenant_id),
    'students_active', (SELECT count(*) FROM public.students WHERE tenant_id = p_tenant_id AND lower(coalesce(status, '')) = 'active'),
    'students_inactive', (SELECT count(*) FROM public.students WHERE tenant_id = p_tenant_id AND lower(coalesce(status, '')) = 'inactive'),
    'students_completed', (SELECT count(*) FROM public.students WHERE tenant_id = p_tenant_id AND lower(coalesce(status, '')) = 'completed'),
    'admissions_confirmed', (SELECT count(*) FROM public.admissions WHERE tenant_id = p_tenant_id AND lower(coalesce(status, '')) = 'confirmed'),
    'verified_collections_total', (
      SELECT coalesce(sum(amount), 0)
      FROM public.payments
      WHERE tenant_id = p_tenant_id
        AND (lower(coalesce(verification_status, '')) = 'verified' OR lower(coalesce(status, '')) = 'approved')
    ),
    'pending_payments_total', (
      SELECT coalesce(sum(amount), 0)
      FROM public.payments
      WHERE tenant_id = p_tenant_id
        AND lower(coalesce(verification_status, '')) = 'pending'
    ),
    'leads_total', (SELECT count(*) FROM public.leads WHERE tenant_id = p_tenant_id),
    'sap_allocations_active', (
      SELECT count(*)
      FROM public.sap_server_allocations
      WHERE tenant_id = p_tenant_id AND lower(coalesce(status, '')) = 'active'
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_summary_counts(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dashboard_summary_counts(text) TO authenticated, service_role;
