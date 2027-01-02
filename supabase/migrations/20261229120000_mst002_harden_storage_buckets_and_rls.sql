-- ==============================================================================
-- NEXT-GEN ERP & LMS: MST-002 STORAGE PRIVACY & RLS HARDENING
-- Migration: 20261229120000_mst002_harden_storage_buckets_and_rls.sql
-- Purpose: Ensure all sensitive storage buckets are private and remove legacy
--          permissive public SELECT/INSERT policies on storage.objects.
-- Non-destructive: Preserves all existing storage objects and hardened policies.
-- ==============================================================================

-- 1. Create any missing sensitive buckets as private and enforce public = false
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'payment-proofs',
    'payment-proofs',
    false,
    10485760,
    ARRAY['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
  ),
  (
    'student-photos',
    'student-photos',
    false,
    2097152,
    ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
  ),
  (
    'documents',
    'documents',
    false,
    20971520,
    ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp']
  )
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Enforce public = false on all sensitive document buckets (including screenshots)
UPDATE storage.buckets
SET public = false
WHERE id IN (
  'payment-proofs',
  'student-photos',
  'resumes',
  'assignments',
  'doubt-attachments',
  'receipts',
  'screenshots',
  'documents'
);

-- Keep avatars intentionally public for non-sensitive profile display pictures
UPDATE storage.buckets
SET public = true
WHERE id = 'avatars';

-- 2. Drop legacy overly-permissive public policies that bypassed RLS hardening
DROP POLICY IF EXISTS "Public can view active storage objects" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload storage objects" ON storage.objects;
DROP POLICY IF EXISTS "LMS Public Read Policy" ON storage.objects;
DROP POLICY IF EXISTS "LMS Upload Policy" ON storage.objects;
DROP POLICY IF EXISTS "LMS Update Policy" ON storage.objects;
DROP POLICY IF EXISTS "LMS Delete Policy" ON storage.objects;

-- 3. Restrict direct client access to server-managed sensitive buckets
DROP POLICY IF EXISTS "payment_proofs_server_only" ON storage.objects;
CREATE POLICY "payment_proofs_server_only"
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO anon, authenticated
USING (bucket_id <> 'payment-proofs')
WITH CHECK (bucket_id <> 'payment-proofs');

DROP POLICY IF EXISTS "student_photos_server_only" ON storage.objects;
CREATE POLICY "student_photos_server_only"
ON storage.objects
AS RESTRICTIVE
FOR ALL
TO anon, authenticated
USING (bucket_id <> 'student-photos')
WITH CHECK (bucket_id <> 'student-photos');

-- 4. Explicit authenticated-only policies for onboarding verification documents
DROP POLICY IF EXISTS "Authorized Documents Read Policy" ON storage.objects;
CREATE POLICY "Authorized Documents Read Policy"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'documents'
  AND (
    (auth.jwt()->>'role' IN ('super_admin', 'admin', 'counsellor', 'onboarding_team'))
    OR (auth.uid() = owner)
    OR (name LIKE (auth.uid() || '/%'))
  )
);

DROP POLICY IF EXISTS "Authorized Documents Upload Policy" ON storage.objects;
CREATE POLICY "Authorized Documents Upload Policy"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'documents'
  AND (
    (auth.uid() = owner)
    OR (name LIKE (auth.uid() || '/%'))
    OR (auth.jwt()->>'role' IN ('super_admin', 'admin', 'counsellor', 'onboarding_team'))
  )
);
