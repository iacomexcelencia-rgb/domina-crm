-- Audited, read-only customer account previews for DOMINA platform admins.
--
-- The application deliberately does not impersonate the customer's auth
-- session. Preview data is fetched server-side with the service role only
-- after requirePlatformAdmin() succeeds, and every page view is recorded here.

CREATE TABLE IF NOT EXISTS public.platform_support_access_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_admin_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('overview', 'contacts', 'pipeline')),
  page_number INTEGER NOT NULL DEFAULT 1 CHECK (page_number >= 1),
  has_search BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_platform_support_access_logs_admin_created
  ON public.platform_support_access_logs (platform_admin_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_platform_support_access_logs_account_created
  ON public.platform_support_access_logs (account_id, created_at DESC);

ALTER TABLE public.platform_support_access_logs ENABLE ROW LEVEL SECURITY;

-- Browser clients never need this table. The server-side service role is the
-- only writer/reader, so no RLS policy is intentionally created.
REVOKE ALL ON TABLE public.platform_support_access_logs FROM anon, authenticated;
GRANT ALL ON TABLE public.platform_support_access_logs TO service_role;

COMMENT ON TABLE public.platform_support_access_logs IS
  'Append-only audit trail for platform-admin read-only account previews.';
