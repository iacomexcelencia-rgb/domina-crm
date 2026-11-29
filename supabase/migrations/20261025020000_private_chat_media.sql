-- Apply only AFTER the authenticated viewer/delivery routes are deployed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
INSERT INTO domina_security.release_snapshots(release,kind,object_key,payload)
SELECT '20261025020000','bucket',id,to_jsonb(b) FROM storage.buckets b WHERE id='chat-media'
ON CONFLICT DO NOTHING;
INSERT INTO domina_security.release_snapshots(release,kind,object_key,payload)
SELECT '20261025020000','policy',policyname,to_jsonb(p) FROM pg_policies p
WHERE schemaname='storage' AND tablename='objects' AND policyname='Chat media is publicly readable'
ON CONFLICT DO NOTHING;
-- Stop rather than invalidate attachments currently queued by the old UI/server.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM public.mirror_outbound_jobs WHERE status IN ('queued','processing')
    AND media_url LIKE '%/storage/v1/object/public/chat-media/%') OR
    EXISTS(SELECT 1 FROM public.mirror_group_outbound_jobs WHERE status IN ('queued','processing')
    AND media_url LIKE '%/storage/v1/object/public/chat-media/%') THEN
    RAISE EXCEPTION 'Legacy attachment delivery still queued; retry after it completes';
  END IF;
END $$;
UPDATE storage.buckets SET public=false WHERE id='chat-media';
DROP POLICY IF EXISTS "Chat media is publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Members can read chat media" ON storage.objects;
CREATE POLICY "Members can read chat media" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='chat-media' AND EXISTS (
  SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid()
  AND ('account-' || p.account_id::text)=(storage.foldername(name))[1]
));
COMMIT;
