-- Migration: 003_budget_history.sql
-- Additive only: preserves all existing Admin-owned columns and data.
-- Tracks previous_deal_value on public.leads so the app displays Previous -> Updated budget cleanly.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS previous_deal_value NUMERIC;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'schema_migrations'
  ) THEN
    INSERT INTO public.schema_migrations (version, description, applied_by)
    VALUES (
      '003_budget_history',
      'Add previous_deal_value column to leads for budget revision tracking',
      'sales_mobile_sync'
    )
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;
