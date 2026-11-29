-- Production can have event-sales RPCs without the older authorization helper.
-- Keep its contract explicit so the Mirror worker can execute service-only RPCs.
CREATE OR REPLACE FUNCTION public.is_service_role_request()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', TRUE), ''),
    (NULLIF(current_setting('request.jwt.claims', TRUE), '')::jsonb)->>'role',
    ''
  ) = 'service_role';
$$;

ALTER FUNCTION public.is_service_role_request() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_service_role_request() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_service_role_request() TO service_role;

COMMENT ON FUNCTION public.is_service_role_request() IS
  'Recognizes service-role PostgREST calls across legacy and JSON JWT claims.';
