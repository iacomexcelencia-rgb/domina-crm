-- WhatsApp groups are deliberately isolated from CRM conversations.
-- A group or participant must never become a contact, lead or deal merely
-- because the linked WhatsApp account received a group message.

ALTER TABLE public.mirror_outbound_jobs
  ALTER COLUMN content_text DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS content_type TEXT NOT NULL DEFAULT 'text',
  ADD COLUMN IF NOT EXISTS media_url TEXT,
  ADD COLUMN IF NOT EXISTS media_mime_type TEXT,
  ADD COLUMN IF NOT EXISTS media_filename TEXT;

CREATE TABLE IF NOT EXISTS public.whatsapp_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  whatsapp_config_id UUID NOT NULL REFERENCES public.whatsapp_config(id) ON DELETE CASCADE,
  group_jid TEXT NOT NULL CHECK (group_jid LIKE '%@g.us'),
  subject TEXT NOT NULL,
  description TEXT,
  participant_count INTEGER NOT NULL DEFAULT 0 CHECK (participant_count >= 0),
  is_announcement BOOLEAN NOT NULL DEFAULT FALSE,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  last_message_text TEXT,
  last_message_at TIMESTAMPTZ,
  unread_count INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (whatsapp_config_id, group_jid)
);

CREATE INDEX IF NOT EXISTS whatsapp_groups_account_enabled_idx
  ON public.whatsapp_groups(account_id, is_enabled, last_message_at DESC);

CREATE TABLE IF NOT EXISTS public.whatsapp_group_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES public.whatsapp_groups(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('participant', 'agent')),
  sender_jid TEXT,
  sender_phone TEXT,
  sender_name TEXT,
  content_type TEXT NOT NULL DEFAULT 'text'
    CHECK (content_type IN ('text', 'image', 'document', 'audio', 'video', 'location')),
  content_text TEXT,
  media_url TEXT,
  media_storage_path TEXT,
  media_mime_type TEXT,
  media_filename TEXT,
  media_size_bytes BIGINT CHECK (media_size_bytes IS NULL OR media_size_bytes >= 0),
  status TEXT NOT NULL DEFAULT 'delivered'
    CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed')),
  provider_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, provider_message_id)
);

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS media_storage_path TEXT,
  ADD COLUMN IF NOT EXISTS media_mime_type TEXT,
  ADD COLUMN IF NOT EXISTS media_filename TEXT,
  ADD COLUMN IF NOT EXISTS media_size_bytes BIGINT;

CREATE INDEX IF NOT EXISTS whatsapp_group_messages_group_created_idx
  ON public.whatsapp_group_messages(group_id, created_at);

CREATE TABLE IF NOT EXISTS public.mirror_group_outbound_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  whatsapp_config_id UUID NOT NULL REFERENCES public.whatsapp_config(id) ON DELETE CASCADE,
  group_id UUID NOT NULL REFERENCES public.whatsapp_groups(id) ON DELETE CASCADE,
  message_id UUID NOT NULL UNIQUE REFERENCES public.whatsapp_group_messages(id) ON DELETE CASCADE,
  group_jid TEXT NOT NULL CHECK (group_jid LIKE '%@g.us'),
  content_type TEXT NOT NULL DEFAULT 'text'
    CHECK (content_type IN ('text', 'image', 'document', 'audio')),
  content_text TEXT,
  media_url TEXT,
  media_mime_type TEXT,
  media_filename TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  provider_message_id TEXT,
  last_error TEXT,
  claimed_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS mirror_group_outbound_jobs_pending_idx
  ON public.mirror_group_outbound_jobs(whatsapp_config_id, status, created_at)
  WHERE status IN ('queued', 'processing');

CREATE TABLE IF NOT EXISTS public.whatsapp_group_document_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  group_message_id UUID NOT NULL REFERENCES public.whatsapp_group_messages(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE CASCADE,
  deal_id UUID REFERENCES public.deals(id) ON DELETE CASCADE,
  linked_by_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(contact_id, deal_id) = 1)
);

CREATE OR REPLACE FUNCTION public.increment_whatsapp_group_unread(
  p_group_id UUID,
  p_last_message_text TEXT,
  p_last_message_at TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.whatsapp_groups
  SET unread_count = unread_count + 1,
      last_message_text = p_last_message_text,
      last_message_at = p_last_message_at,
      updated_at = NOW()
  WHERE id = p_group_id;
$$;

ALTER FUNCTION public.increment_whatsapp_group_unread(UUID, TEXT, TIMESTAMPTZ)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.increment_whatsapp_group_unread(UUID, TEXT, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_whatsapp_group_unread(UUID, TEXT, TIMESTAMPTZ)
  TO service_role;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_group_document_contact_unique
  ON public.whatsapp_group_document_links(group_message_id, contact_id)
  WHERE contact_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_group_document_deal_unique
  ON public.whatsapp_group_document_links(group_message_id, deal_id)
  WHERE deal_id IS NOT NULL;

ALTER TABLE public.whatsapp_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_group_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mirror_group_outbound_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_group_document_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS whatsapp_groups_select ON public.whatsapp_groups;
CREATE POLICY whatsapp_groups_select ON public.whatsapp_groups
  FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS whatsapp_group_messages_select ON public.whatsapp_group_messages;
CREATE POLICY whatsapp_group_messages_select ON public.whatsapp_group_messages
  FOR SELECT USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS whatsapp_group_document_links_select ON public.whatsapp_group_document_links;
CREATE POLICY whatsapp_group_document_links_select ON public.whatsapp_group_document_links
  FOR SELECT USING (public.is_account_member(account_id));

REVOKE ALL ON public.whatsapp_groups FROM anon, authenticated;
REVOKE ALL ON public.whatsapp_group_messages FROM anon, authenticated;
REVOKE ALL ON public.mirror_group_outbound_jobs FROM anon, authenticated;
REVOKE ALL ON public.whatsapp_group_document_links FROM anon, authenticated;

GRANT SELECT ON public.whatsapp_groups TO authenticated;
GRANT SELECT ON public.whatsapp_group_messages TO authenticated;
GRANT SELECT ON public.whatsapp_group_document_links TO authenticated;
GRANT ALL ON public.whatsapp_groups TO service_role;
GRANT ALL ON public.whatsapp_group_messages TO service_role;
GRANT ALL ON public.mirror_group_outbound_jobs TO service_role;
GRANT ALL ON public.whatsapp_group_document_links TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('whatsapp-mirror-media', 'whatsapp-mirror-media', FALSE, 31457280)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'whatsapp_groups'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.whatsapp_groups;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'whatsapp_group_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.whatsapp_group_messages;
  END IF;
END $$;

COMMENT ON TABLE public.whatsapp_groups IS
  'Discovered WhatsApp groups. Disabled by default and isolated from CRM contacts and automations.';
COMMENT ON TABLE public.whatsapp_group_messages IS
  'Manual-only group inbox. These rows never feed lead intake, flows, automations or AI replies.';
COMMENT ON TABLE public.whatsapp_group_document_links IS
  'Explicit human links from a group attachment to an existing contact or deal.';
