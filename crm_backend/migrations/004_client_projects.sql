-- Migration: 004_client_projects.sql
-- Additive & idempotent: preserves all existing Admin-owned columns and data.
-- Introduces public.lead_projects for strict per-project isolation (requirements, budgets, summaries).

CREATE TABLE IF NOT EXISTS public.lead_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('upcoming', 'active', 'on_hold', 'completed', 'cancelled')),
  stage TEXT NOT NULL DEFAULT 'New',
  deal_value NUMERIC NOT NULL DEFAULT 0,
  previous_deal_value NUMERIC,
  summary TEXT,
  requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_promise TEXT,
  next_action TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.lead_projects ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_lead_projects_lead_status_updated
  ON public.lead_projects (lead_id, status, updated_at DESC);

ALTER TABLE public.call_logs
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.lead_projects(id) ON DELETE SET NULL;

ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.lead_projects(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_call_logs_project_id ON public.call_logs (project_id);
CREATE INDEX IF NOT EXISTS idx_meetings_project_id ON public.meetings (project_id);

-- Idempotent backfill: create an initial project row for existing leads that have none yet
INSERT INTO public.lead_projects (
  lead_id, title, status, stage, deal_value, previous_deal_value,
  summary, requirements, last_promise, next_action
)
SELECT
  l.id,
  COALESCE(NULLIF(TRIM(l.current_project_title), ''), 'Main Project'),
  CASE
    WHEN l.stage = 'Won' THEN 'completed'
    WHEN l.stage = 'Lost' THEN 'cancelled'
    ELSE 'active'
  END,
  COALESCE(l.stage, 'New'),
  COALESCE(l.deal_value, 0),
  l.previous_deal_value,
  l.last_summary,
  COALESCE(l.requirements, '[]'::jsonb),
  l.last_promise,
  l.next_action
FROM public.leads l
WHERE NOT EXISTS (
  SELECT 1 FROM public.lead_projects p WHERE p.lead_id = l.id
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'schema_migrations'
  ) THEN
    INSERT INTO public.schema_migrations (version, description, applied_by)
    VALUES (
      '004_client_projects',
      'Create lead_projects table and add project_id to call_logs and meetings',
      'sales_mobile_sync'
    )
    ON CONFLICT (version) DO NOTHING;
  END IF;
END $$;
