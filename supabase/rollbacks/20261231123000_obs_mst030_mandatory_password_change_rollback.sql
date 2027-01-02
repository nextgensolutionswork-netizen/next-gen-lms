-- Fail-closed rollback for OBS-MST030-02.
-- Preserves existing column data while removing only the guard trigger/function if required.
-- Do NOT drop must_change_password automatically if any account has pending activation.
DROP TRIGGER IF EXISTS trg_guard_profile_must_change_password ON public.profiles;
DROP FUNCTION IF EXISTS public.guard_profile_must_change_password();
