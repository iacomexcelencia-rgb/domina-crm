-- Contact location and unified server-side filtering.
-- SECURITY INVOKER keeps the existing contacts/contact_tags RLS in force.

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS state_code VARCHAR(2);

ALTER TABLE public.contacts
  DROP CONSTRAINT IF EXISTS contacts_state_code_format;

ALTER TABLE public.contacts
  ADD CONSTRAINT contacts_state_code_format
  CHECK (state_code IS NULL OR state_code ~ '^[A-Z]{2}$');

CREATE INDEX IF NOT EXISTS idx_contacts_account_state_city
  ON public.contacts (account_id, state_code, city);

CREATE OR REPLACE FUNCTION public.filter_contacts(
  p_tag_ids UUID[] DEFAULT '{}'::UUID[],
  p_search TEXT DEFAULT NULL,
  p_state_code TEXT DEFAULT NULL,
  p_city TEXT DEFAULT NULL,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0
)
RETURNS TABLE (contact contacts, total_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH matched AS (
    SELECT c.id, c.created_at
    FROM contacts c
    WHERE (
        coalesce(array_length(p_tag_ids, 1), 0) = 0
        OR EXISTS (
          SELECT 1
          FROM contact_tags ct
          WHERE ct.contact_id = c.id
            AND ct.tag_id = ANY(p_tag_ids)
        )
      )
      AND (
        nullif(btrim(p_search), '') IS NULL
        OR c.name ILIKE '%' || btrim(p_search) || '%'
        OR c.phone ILIKE '%' || btrim(p_search) || '%'
        OR c.email ILIKE '%' || btrim(p_search) || '%'
        OR c.company ILIKE '%' || btrim(p_search) || '%'
        OR c.city ILIKE '%' || btrim(p_search) || '%'
        OR c.state_code ILIKE '%' || btrim(p_search) || '%'
      )
      AND (
        nullif(btrim(p_state_code), '') IS NULL
        OR c.state_code = upper(btrim(p_state_code))
      )
      AND (
        nullif(btrim(p_city), '') IS NULL
        OR lower(c.city) = lower(btrim(p_city))
      )
  ),
  page AS (
    SELECT id, count(*) OVER() AS total_count
    FROM matched
    ORDER BY created_at DESC, id
    LIMIT greatest(1, least(coalesce(p_limit, 25), 100))
    OFFSET greatest(coalesce(p_offset, 0), 0)
  )
  SELECT c AS contact, page.total_count
  FROM page
  JOIN contacts c ON c.id = page.id
  ORDER BY c.created_at DESC, c.id;
$$;

ALTER FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, TEXT, INT, INT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, TEXT, INT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.filter_contacts(UUID[], TEXT, TEXT, TEXT, INT, INT) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_contact_locations()
RETURNS TABLE (state_code TEXT, city TEXT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT DISTINCT c.state_code::TEXT, c.city
  FROM contacts c
  WHERE c.state_code IS NOT NULL OR c.city IS NOT NULL
  ORDER BY 1 NULLS LAST, 2 NULLS LAST;
$$;

ALTER FUNCTION public.list_contact_locations() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.list_contact_locations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_contact_locations() TO authenticated;
