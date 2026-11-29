-- Run inside a transaction and ROLLBACK. No fixtures or pg_net sends commit.
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
DO $$
DECLARE cfg public.whatsapp_config%ROWTYPE; contact_id uuid; conversation_id uuid;
  event_id uuid; same_id uuid; worker_a uuid:=gen_random_uuid(); worker_b uuid:=gen_random_uuid();
  receipt public.mirror_inbound_events%ROWTYPE; ev jsonb; persisted jsonb; message_data jsonb;
  group_id uuid; group_event uuid; before_jobs integer;
BEGIN
  IF EXISTS(SELECT 1 FROM public.mirror_inbound_events) THEN RAISE EXCEPTION 'Probe requires empty new queue'; END IF;
  SELECT * INTO STRICT cfg FROM public.whatsapp_config WHERE account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3' LIMIT 1;
  ev:=jsonb_build_object('account_id',cfg.account_id,'whatsapp_config_id',cfg.id,'event_key','transactional-probe',
    'stream_key','transactional-probe','kind','message','payload',jsonb_build_object('accountId',cfg.account_id,
      'whatsappConfigId',cfg.id,'providerMessageId','transactional-probe','from','5599999999999',
      'provider','baileys','type','text','text','transactional probe'));
  SELECT * INTO event_id FROM public.enqueue_mirror_inbound_events(jsonb_build_array(ev));
  SELECT * INTO same_id FROM public.enqueue_mirror_inbound_events(jsonb_build_array(ev));
  IF event_id<>same_id OR (SELECT count(*) FROM public.mirror_inbound_events)<>1 THEN RAISE EXCEPTION 'Dedup failed'; END IF;
  SELECT * INTO receipt FROM public.claim_mirror_inbound_event(worker_a);
  IF receipt.id<>event_id THEN RAISE EXCEPTION 'Claim failed'; END IF;
  IF EXISTS(SELECT 1 FROM public.claim_mirror_inbound_event(worker_b)) THEN RAISE EXCEPTION 'Concurrent claim duplicated'; END IF;
  UPDATE public.mirror_inbound_events SET locked_at=now()-interval '3 minutes' WHERE id=event_id;
  SELECT * INTO receipt FROM public.claim_mirror_inbound_event(worker_b);
  IF receipt.id<>event_id OR receipt.attempts<>2 THEN RAISE EXCEPTION 'Crash recovery failed'; END IF;
  INSERT INTO public.contacts(account_id,user_id,name,phone)
    VALUES(cfg.account_id,cfg.user_id,'TRANSACTIONAL PROBE - ROLLBACK','559900000000000') RETURNING id INTO contact_id;
  INSERT INTO public.conversations(account_id,user_id,contact_id,whatsapp_config_id)
    VALUES(cfg.account_id,cfg.user_id,contact_id,cfg.id) RETURNING id INTO conversation_id;
  message_data:=jsonb_build_object('conversation_id',conversation_id,'content_type','text','content_text','probe',
    'created_at',now());
  BEGIN
    PERFORM public.persist_mirror_inbound_message(event_id,worker_a,message_data);
    RAISE EXCEPTION 'Old lease accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  SELECT count(*) INTO before_jobs FROM public.event_sales_inbound_jobs;
  persisted:=public.persist_mirror_inbound_message(event_id,worker_b,message_data);
  IF (persisted->>'first_inbound')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'First turn lost'; END IF;
  PERFORM public.persist_mirror_inbound_message(event_id,worker_b,message_data);
  IF (SELECT count(*) FROM public.messages WHERE mirror_inbound_event_id=event_id)<>1 THEN RAISE EXCEPTION 'Message duplicated'; END IF;
  IF (SELECT unread_count FROM public.conversations WHERE id=conversation_id)<>1 THEN RAISE EXCEPTION 'Unread duplicated'; END IF;
  IF (SELECT count(*) FROM public.event_sales_inbound_jobs WHERE message_id=(persisted->>'id')::uuid)>1 THEN RAISE EXCEPTION 'AI duplicated'; END IF;
  UPDATE public.mirror_inbound_events SET status='completed',locked_by=NULL,locked_at=NULL WHERE id=event_id;

  BEGIN
    PERFORM public.enqueue_mirror_inbound_events(jsonb_build_array(ev || jsonb_build_object('account_id',gen_random_uuid())));
    RAISE EXCEPTION 'Foreign account accepted';
  EXCEPTION WHEN no_data_found THEN NULL; END;

  INSERT INTO public.whatsapp_groups(account_id,whatsapp_config_id,group_jid,subject,is_enabled)
    VALUES(cfg.account_id,cfg.id,'999999999999999@g.us','TRANSACTIONAL PROBE',true) RETURNING id INTO group_id;
  ev:=ev || jsonb_build_object('kind','group_message','event_key','group-probe','stream_key','999999999999999@g.us',
    'payload',jsonb_build_object('groupJid','999999999999999@g.us','providerMessageId','group-probe','direction','participant_inbound'));
  SELECT * INTO group_event FROM public.enqueue_mirror_inbound_events(jsonb_build_array(ev));
  SELECT * INTO receipt FROM public.claim_mirror_inbound_event(worker_b);
  message_data:=jsonb_build_object('sender_type','participant','content_type','text','content_text','group probe','created_at',now());
  PERFORM public.persist_mirror_group_message(group_event,worker_b,group_id,message_data);
  IF public.persist_mirror_group_message(group_event,worker_b,group_id,message_data)<>'duplicate' THEN RAISE EXCEPTION 'Group dedup failed'; END IF;
  IF (SELECT unread_count FROM public.whatsapp_groups WHERE id=group_id)<>1 THEN RAISE EXCEPTION 'Group counter failed'; END IF;
  IF has_function_privilege('anon','public.enqueue_mirror_inbound_events(jsonb)','EXECUTE') OR
    has_function_privilege('authenticated','public.claim_mirror_inbound_event(uuid)','EXECUTE') OR
    has_table_privilege('authenticated','public.mirror_inbound_events','SELECT') THEN RAISE EXCEPTION 'Queue permission leak'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: rollback completo; deduplicacao, lease, isolamento, contador e grupos' AS verificacao;
