-- Allow 'Offline' in admissions.training_mode and batches.training_mode CHECK constraints
-- Matches LeadTrainingPreference and AdmissionInput ('Online' | 'Offline' | 'Classroom' | 'Hybrid')

DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.admissions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%training_mode%'
  LOOP
    EXECUTE format('ALTER TABLE public.admissions DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;

  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.batches'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%training_mode%'
  LOOP
    EXECUTE format('ALTER TABLE public.batches DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END $$;

ALTER TABLE public.admissions
  ADD CONSTRAINT admissions_training_mode_check
  CHECK (training_mode IN ('Online', 'Offline', 'Classroom', 'Hybrid'));

ALTER TABLE public.batches
  ADD CONSTRAINT batches_training_mode_check
  CHECK (training_mode IN ('Online', 'Offline', 'Classroom', 'Hybrid'));
-- Allow 'Offline' in admissions.training_mode and batches.training_mode CHECK constraints
-- Matches LeadTrainingPreference and AdmissionInput ('Online' | 'Offline' | 'Classroom' | 'Hybrid')

DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.admissions'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%training_mode%'
  LOOP
    EXECUTE format('ALTER TABLE public.admissions DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;

  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.batches'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%training_mode%'
  LOOP
    EXECUTE format('ALTER TABLE public.batches DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END $$;

ALTER TABLE public.admissions
  ADD CONSTRAINT admissions_training_mode_check
  CHECK (training_mode IN ('Online', 'Offline', 'Classroom', 'Hybrid'));

ALTER TABLE public.batches
  ADD CONSTRAINT batches_training_mode_check
  CHECK (training_mode IN ('Online', 'Offline', 'Classroom', 'Hybrid'));
