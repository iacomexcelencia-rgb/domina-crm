-- Run inside BEGIN; synthetic rows and changed functions are ALWAYS rolled back.
SET LOCAL request.jwt.claims='{"role":"service_role"}';
DO $$
BEGIN
  IF public.scheduled_mirror_window_open('2026-10-25 08:59:59-03') OR
    NOT public.scheduled_mirror_window_open('2026-10-25 09:00:00-03') OR
    NOT public.scheduled_mirror_window_open('2026-10-25 19:59:59-03') OR
    public.scheduled_mirror_window_open('2026-10-25 20:00:00-03') OR
    NOT public.scheduled_mirror_window_open('2026-10-26 09:00:00-03') THEN
    RAISE EXCEPTION 'Aracaju sending window boundary failure';
  END IF;
END;
$$;
-- A transaction-local window makes this test repeatable outside business hours.
CREATE OR REPLACE FUNCTION public.scheduled_mirror_window_open(p_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path=public AS $$ SELECT true $$;
DO $$
DECLARE cfg public.whatsapp_config%ROWTYPE; foreign_cfg public.whatsapp_config%ROWTYPE;
  ct1 uuid; ct2 uuid; bid uuid; rid uuid; jid uuid; affected integer; preview jsonb; snapshot jsonb;
  original_messages bigint; original_deals bigint;
BEGIN
  SELECT * INTO STRICT cfg FROM public.whatsapp_config WHERE account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3' AND provider='baileys' LIMIT 1;
  SELECT * INTO STRICT foreign_cfg FROM public.whatsapp_config WHERE account_id='3521eb49-6d9e-486c-9340-c401e0fe54bf' LIMIT 1;
  IF EXISTS(SELECT 1 FROM public.scheduled_mirror_recipients WHERE account_id=cfg.account_id AND status IN ('pending','queued')) THEN
    RAISE EXCEPTION 'Verification requires no active real schedules';
  END IF;
  SELECT count(*) INTO original_messages FROM public.messages;
  SELECT count(*) INTO original_deals FROM public.deals;
  -- Never visible to the worker: this entire transaction ends in rollback.
  UPDATE public.event_sales_operations SET ai_enabled=false,status='paused' WHERE account_id=cfg.account_id;
  UPDATE public.whatsapp_config SET provider_status='disconnected',provider_desired_state='disconnected',provider_worker_heartbeat_at=now() WHERE id=cfg.id;
  INSERT INTO public.contacts(account_id,user_id,name,phone) VALUES(cfg.account_id,cfg.user_id,'ROLLBACK SCHEDULE A','559900000000011') RETURNING id INTO ct1;
  INSERT INTO public.contacts(account_id,user_id,name,phone) VALUES(cfg.account_id,cfg.user_id,'ROLLBACK SCHEDULE B','559900000000012') RETURNING id INTO ct2;
  preview:=public.preview_scheduled_mirror_data(cfg.account_id,'manual',ARRAY[ct1,ct1,ct2]);
  IF (preview->>'total')::integer<>2 OR (preview->>'eligible')::integer<>2 THEN RAISE EXCEPTION 'Selection/deduplication failed'; END IF;
  snapshot:=jsonb_build_object(ct1::text,jsonb_build_object('name','Ana Teste','body',null),ct2::text,jsonb_build_object('name','Bia Teste','body',null));
  BEGIN
    PERFORM public.create_scheduled_mirror_batch_reviewed(cfg.account_id,cfg.user_id,foreign_cfg.id,'Olá {nome}','manual',now(),ARRAY[ct1,ct2],null,null,null,snapshot);
    RAISE EXCEPTION 'Cross-account channel accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid scheduled mirror channel or owner' THEN RAISE; END IF; END;
  bid:=public.create_scheduled_mirror_batch_reviewed(cfg.account_id,cfg.user_id,cfg.id,'Olá {nome}','manual',now(),ARRAY[ct1,ct1,ct2],null,null,null,snapshot);
  IF public.dispatch_scheduled_mirror_messages() IS NOT NULL THEN RAISE EXCEPTION 'Offline channel dispatched'; END IF;
  IF (SELECT count(*) FROM public.messages)<>original_messages THEN RAISE EXCEPTION 'Offline channel created message'; END IF;
  UPDATE public.whatsapp_config SET provider_status='connected',provider_desired_state='connected' WHERE id=cfg.id;
  rid:=public.dispatch_scheduled_mirror_messages();
  IF rid IS NULL THEN RAISE EXCEPTION 'AI-off schedule did not dispatch'; END IF;
  SELECT outbound_job_id INTO jid FROM public.scheduled_mirror_recipients WHERE id=rid;
  IF NOT EXISTS(SELECT 1 FROM public.mirror_outbound_jobs WHERE id=jid AND event_sales_operation_id IS NULL AND content_text IN ('Olá Ana','Olá Bia')) THEN
    RAISE EXCEPTION 'Unexpected AI dependency or personalization mismatch'; END IF;
  IF public.dispatch_scheduled_mirror_messages() IS NOT NULL THEN RAISE EXCEPTION 'Duplicate queue entry'; END IF;
  PERFORM public.set_scheduled_mirror_batch_status(cfg.account_id,bid,'pause');
  UPDATE public.mirror_outbound_jobs SET status='processing' WHERE id=jid AND status='queued';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Paused batch claimed'; END IF;
  PERFORM public.set_scheduled_mirror_batch_status(cfg.account_id,bid,'resume');
  UPDATE public.whatsapp_config SET provider_desired_state='disconnected' WHERE id=cfg.id;
  UPDATE public.mirror_outbound_jobs SET status='processing' WHERE id=jid AND status='queued';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Disconnected batch claimed'; END IF;
  UPDATE public.whatsapp_config SET provider_desired_state='connected',provider_worker_heartbeat_at=now()-interval '3 minutes' WHERE id=cfg.id;
  UPDATE public.mirror_outbound_jobs SET status='processing' WHERE id=jid AND status='queued';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Stale worker claimed'; END IF;
  UPDATE public.whatsapp_config SET provider_worker_heartbeat_at=now() WHERE id=cfg.id;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.scheduled_mirror_window_open(p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path=public AS ''SELECT false''';
  UPDATE public.mirror_outbound_jobs SET status='processing' WHERE id=jid AND status='queued';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 OR public.dispatch_scheduled_mirror_messages() IS NOT NULL THEN RAISE EXCEPTION 'Closed sending window ignored'; END IF;
  EXECUTE 'CREATE OR REPLACE FUNCTION public.scheduled_mirror_window_open(p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path=public AS ''SELECT true''';
  UPDATE public.mirror_outbound_jobs SET status='processing' WHERE id=jid AND status='queued';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>1 THEN RAISE EXCEPTION 'AI-off claim rejected'; END IF;
  UPDATE public.mirror_outbound_jobs SET status='processing' WHERE id=jid AND status='queued';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Duplicate claim'; END IF;
  UPDATE public.mirror_outbound_jobs SET status='sent',completed_at=now() WHERE id=jid;
  IF public.dispatch_scheduled_mirror_messages() IS NOT NULL THEN RAISE EXCEPTION 'Two-minute interval ignored'; END IF;
  UPDATE public.mirror_outbound_jobs SET completed_at=now()-interval '3 minutes' WHERE id=jid;
  rid:=public.dispatch_scheduled_mirror_messages();
  IF rid IS NULL THEN RAISE EXCEPTION 'Did not resume remaining recipient'; END IF;
  SELECT outbound_job_id INTO jid FROM public.scheduled_mirror_recipients WHERE id=rid;
  INSERT INTO public.event_sales_opt_outs(account_id,contact_id,reason)
    SELECT account_id,contact_id,'rollback test' FROM public.scheduled_mirror_recipients WHERE id=rid;
  UPDATE public.mirror_outbound_jobs SET status='processing' WHERE id=jid AND status='queued';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Opt-out ignored'; END IF;
  PERFORM public.dispatch_scheduled_mirror_messages();
  IF NOT EXISTS(SELECT 1 FROM public.scheduled_mirror_recipients WHERE id=rid AND status='skipped') THEN RAISE EXCEPTION 'Opt-out not reconciled'; END IF;
  IF (SELECT count(*) FROM public.deals)<>original_deals THEN RAISE EXCEPTION 'Scheduling created a deal'; END IF;
  -- A second batch verifies explicit cancellation without ever delivering it.
  bid:=public.create_scheduled_mirror_batch(cfg.account_id,cfg.user_id,cfg.id,'Cancel probe','manual',now(),
    ARRAY(SELECT contact_id FROM public.scheduled_mirror_recipients WHERE batch_id=bid AND status='sent'));
  PERFORM public.set_scheduled_mirror_batch_status(cfg.account_id,bid,'cancel');
  IF EXISTS(SELECT 1 FROM public.scheduled_mirror_recipients WHERE batch_id=bid AND status IN ('pending','queued')) THEN RAISE EXCEPTION 'Cancel left active recipients'; END IF;
  IF has_function_privilege('anon','public.dispatch_scheduled_mirror_messages()','EXECUTE') OR
    has_function_privilege('authenticated','public.dispatch_scheduled_mirror_messages()','EXECUTE') THEN RAISE EXCEPTION 'Public dispatch permission'; END IF;
END;
$$;
SELECT 'PASS: AI independence, explicit channel, account isolation, frozen names, deduplication, disconnect, heartbeat, time window, pause/resume, interval, opt-out, cancel, no deal creation' AS result;
ROLLBACK;
