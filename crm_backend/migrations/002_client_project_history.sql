-- Migration: 002_client_project_history.sql
-- Additive only: preserves all existing Admin-owned columns and data.
-- Adds current_project_title and project_history (JSONB array) to public.leads
-- so completed/older projects are archived cleanly while keeping all call_logs append-only.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS current_project_title TEXT,
  ADD COLUMN IF NOT EXISTS project_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Record migration if schema_migrations table exists
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'schema_migrations'
  ) THEN
    INSERT INTO public.schema_migrations (version, description, applied_by)
    VALUES (
      '002_client_project_history',
      'Add current_project_title and project_history JSONB column to leads',
      'sales_mobile_sync'
    )
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;
