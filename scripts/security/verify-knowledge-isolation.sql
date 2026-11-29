-- Synthetic rows exist only in this transaction and are rolled back.
BEGIN;
SET LOCAL statement_timeout='30s';
SELECT set_config('domina.audit_owner','871ea986-9d9b-4d7b-a0f8-da44687a1de3',true);
SELECT set_config('domina.audit_other_user',(SELECT user_id::text FROM public.profiles WHERE account_id<>current_setting('domina.audit_owner')::uuid LIMIT 1),true);
SELECT set_config('domina.audit_owner_user',(SELECT user_id::text FROM public.profiles WHERE account_id=current_setting('domina.audit_owner')::uuid LIMIT 1),true);
WITH document AS (
  INSERT INTO public.ai_knowledge_documents(account_id,title,content)
  VALUES(current_setting('domina.audit_owner')::uuid,'Transactional isolation verification','dominaisolationprobe') RETURNING id
)
INSERT INTO public.ai_knowledge_chunks(document_id,account_id,content,embedding)
SELECT id,current_setting('domina.audit_owner')::uuid,'dominaisolationprobe',array_fill(1::real,ARRAY[1536])::vector FROM document;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('domina.audit_other_user'),true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.match_ai_knowledge_fts(current_setting('domina.audit_owner')::uuid,'dominaisolationprobe',10))<>0
    OR (SELECT count(*) FROM public.match_ai_knowledge_semantic(current_setting('domina.audit_owner')::uuid,array_fill(1::real,ARRAY[1536])::vector::text,10))<>0 THEN
    RAISE EXCEPTION 'Cross-account knowledge leaked';
  END IF;
END $$;
SELECT set_config('request.jwt.claim.sub',current_setting('domina.audit_owner_user'),true);
DO $$ BEGIN
  IF (SELECT count(*) FROM public.match_ai_knowledge_fts(current_setting('domina.audit_owner')::uuid,'dominaisolationprobe',10))<>1
    OR (SELECT count(*) FROM public.match_ai_knowledge_semantic(current_setting('domina.audit_owner')::uuid,array_fill(1::real,ARRAY[1536])::vector::text,10))<>1 THEN
    RAISE EXCEPTION 'Owner knowledge access regressed';
  END IF;
END $$;
ROLLBACK;
SELECT 'PASS: own account allowed, foreign account denied, synthetic data rolled back' AS verification;
