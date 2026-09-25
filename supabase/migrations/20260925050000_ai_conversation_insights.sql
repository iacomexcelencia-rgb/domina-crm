-- DOMINA Advanced / Part 2: persisted conversation intelligence.
-- Generation remains asynchronous and fail-closed behind crm_ai.

CREATE TABLE IF NOT EXISTS public.ai_conversation_insights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  usage_id UUID REFERENCES public.ai_usage_ledger(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  sentiment TEXT NOT NULL
    CHECK (sentiment IN ('positive', 'neutral', 'negative', 'mixed')),
  risk_level TEXT NOT NULL
    CHECK (risk_level IN ('low', 'medium', 'high')),
  qualification_score SMALLINT NOT NULL
    CHECK (qualification_score BETWEEN 0 AND 100),
  extracted_fields JSONB NOT NULL DEFAULT '{}'::JSONB,
  suggested_next_task TEXT,
  suggested_stage TEXT,
  source_last_message_at TIMESTAMPTZ,
  model TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, conversation_id),
  CHECK (BTRIM(summary) <> ''),
  CHECK (jsonb_typeof(extracted_fields) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_ai_conversation_insights_account_updated
  ON public.ai_conversation_insights(account_id, updated_at DESC);

DROP TRIGGER IF EXISTS set_updated_at ON public.ai_conversation_insights;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.ai_conversation_insights
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.ai_conversation_insights ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_conversation_insights FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ai_conversation_insights TO authenticated;
GRANT ALL ON public.ai_conversation_insights TO service_role;

CREATE POLICY ai_conversation_insights_select
  ON public.ai_conversation_insights FOR SELECT
  USING (
    public.is_account_member(account_id)
    AND public.account_has_feature(account_id, 'crm_ai')
  );

COMMENT ON TABLE public.ai_conversation_insights IS
  'Latest managed-AI summary and commercial signals for one conversation. Generated only by the isolated jobs worker.';
