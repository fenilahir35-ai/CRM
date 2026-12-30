-- Migration: 005_crm_calls_api.sql
-- Additive & idempotent: preserves all existing Admin-owned columns and data.
-- Adds optional columns used by /api/crm-calls endpoints on public.leads and public.call_logs.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS call_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_call_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS billing_status TEXT;

ALTER TABLE public.call_logs
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS external_call_id TEXT;

-- Partial unique index for idempotent mobile call-log syncing when external_call_id is provided
CREATE UNIQUE INDEX IF NOT EXISTS idx_call_logs_external_call_id
  ON public.call_logs (external_call_id)
  WHERE external_call_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_call_logs_lead_created_desc
  ON public.call_logs (lead_id, created_at DESC);

-- Backfill call_count and last_call_at on existing leads from call_logs
UPDATE public.leads l
SET call_count = sub.cnt,
    last_call_at = COALESCE(l.last_call_at, sub.last_at)
FROM (
  SELECT lead_id, count(*)::int AS cnt, max(created_at) AS last_at
  FROM public.call_logs
  GROUP BY lead_id
) sub
WHERE l.id = sub.lead_id
  AND (l.call_count = 0 OR l.last_call_at IS NULL);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'schema_migrations'
  ) THEN
    INSERT INTO public.schema_migrations (version, description, applied_by)
    VALUES (
      '005_crm_calls_api',
      'Add call_count, last_call_at, billing_status to leads and status, started_at, ended_at, external_call_id to call_logs',
      'crm_calls_api'
    )
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;
