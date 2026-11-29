BEGIN;
SET LOCAL request.jwt.claims='{"role":"service_role"}';
DO $$
DECLARE cfg whatsapp_config%ROWTYPE; op event_sales_operations%ROWTYPE;
  ct uuid; cv uuid; dl uuid; f event_sales_followups%ROWTYPE; previous_token uuid; j uuid;
  agreed timestamptz;
BEGIN
  SELECT * INTO STRICT cfg FROM whatsapp_config WHERE account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3' LIMIT 1;
  SELECT * INTO STRICT op FROM event_sales_operations WHERE account_id=cfg.account_id LIMIT 1;
  UPDATE event_sales_operations SET send_after='00:00',send_before='23:59:59' WHERE id=op.id;
  UPDATE whatsapp_config SET provider_status='connected',provider_desired_state='connected' WHERE id=cfg.id;
  INSERT INTO contacts(account_id,name,phone) VALUES(cfg.account_id,'SYNTHETIC','559900000000099') RETURNING id INTO ct;
  INSERT INTO conversations(account_id,contact_id,whatsapp_config_id) VALUES(cfg.account_id,ct,cfg.id) RETURNING id INTO cv;
  INSERT INTO deals(account_id,pipeline_id,stage_id,contact_id,conversation_id,status)
    VALUES(cfg.account_id,op.pipeline_id,(op.stage_ids->>'link_sent')::uuid,ct,cv,'open') RETURNING id INTO dl;
  agreed:=((now() AT TIME ZONE 'America/Fortaleza')::date+time '09:00') AT TIME ZONE 'America/Fortaleza';
  IF agreed>now() THEN agreed:=agreed-interval '14 hours'; END IF;
  UPDATE deals SET event_sales_context=jsonb_build_object('commitment',jsonb_build_object(
    'status','scheduled','key','context-test','consent',true,'request','lembrete','dueAt',agreed)) WHERE id=dl;
  INSERT INTO messages(conversation_id,sender_type,content_type,content_text,status,created_at)
    VALUES(cv,'customer','text','Pode sim','received',now()-interval '2 days');
  INSERT INTO event_sales_followups(operation_id,account_id,deal_id,conversation_id,contact_id,step,due_at,source_inbound_at)
    VALUES(op.id,cfg.account_id,dl,cv,ct,1,agreed,now()-interval '2 days') RETURNING * INTO f;
  INSERT INTO messages(conversation_id,sender_type,content_type,content_text,status,created_at)
    VALUES(cv,'customer','text','Onde será?','received',now()-interval '5 minutes');
  IF (SELECT status FROM event_sales_followups WHERE id=f.id)<>'pending' THEN RAISE EXCEPTION 'FAQ lost agreed reminder'; END IF;
  UPDATE event_sales_followups SET due_at=agreed WHERE id=f.id;
  UPDATE conversations SET assigned_agent_id=gen_random_uuid() WHERE id=cv;
  PERFORM public.claim_fabi_followup(cfg.account_id);
  IF (SELECT status FROM event_sales_followups WHERE id=f.id)<>'pending' THEN RAISE EXCEPTION 'Human assignment deleted agreement'; END IF;
  UPDATE conversations SET assigned_agent_id=NULL WHERE id=cv;
  UPDATE event_sales_followups SET due_at=agreed WHERE id=f.id;
  SELECT * INTO STRICT f FROM public.claim_fabi_followup(cfg.account_id);
  IF f.context_inbound_at IS DISTINCT FROM (SELECT max(created_at) FROM messages WHERE conversation_id=cv AND sender_type='customer') THEN RAISE EXCEPTION 'Stale context'; END IF;
  previous_token:=f.claim_token;
  INSERT INTO messages(conversation_id,sender_type,content_type,content_text,status,created_at)
    VALUES(cv,'customer','text','Obrigada','received',now()-interval '1 minute');
  IF public.queue_fabi_followup(f.id,previous_token,'Old text')<>'claim_changed' THEN RAISE EXCEPTION 'Stale generation queued'; END IF;
  UPDATE event_sales_followups SET due_at=agreed WHERE id=f.id;
  SELECT * INTO STRICT f FROM public.claim_fabi_followup(cfg.account_id);
  IF public.queue_fabi_followup(f.id,f.claim_token,'Olá! Podemos retomar?')<>'queued' THEN RAISE EXCEPTION 'Refreshed reminder blocked'; END IF;
  SELECT id INTO STRICT j FROM mirror_outbound_jobs WHERE event_sales_followup_id=f.id;
  IF public.authorize_fabi_delivery(j)<>'allowed' THEN RAISE EXCEPTION 'New context rejected at delivery'; END IF;
  INSERT INTO messages(conversation_id,sender_type,content_type,content_text,status)
    VALUES(cv,'customer','text','Quero esclarecer uma coisa','received');
  IF (SELECT status FROM mirror_outbound_jobs WHERE id=j)<>'failed' OR
     (SELECT status FROM event_sales_followups WHERE id=f.id)<>'pending' THEN RAISE EXCEPTION 'Queued stale text not invalidated'; END IF;
  UPDATE event_sales_followups SET due_at=agreed WHERE id=f.id;
  SELECT * INTO STRICT f FROM public.claim_fabi_followup(cfg.account_id);
  PERFORM public.queue_fabi_followup(f.id,f.claim_token,'Olá! Posso ajudar?');
  SELECT id INTO STRICT j FROM mirror_outbound_jobs WHERE event_sales_followup_id=f.id AND status='queued';
  UPDATE mirror_outbound_jobs SET status='processing',event_sales_socket_started_at=now() WHERE id=j;
  INSERT INTO messages(conversation_id,sender_type,content_type,content_text,status,created_at)
    VALUES(cv,'customer','text','Já paguei','received',now()+interval '1 second');
  IF (SELECT status FROM event_sales_followups WHERE id=f.id)<>'queued' THEN RAISE EXCEPTION 'Ambiguous socket may be resent'; END IF;
  IF public.authorize_fabi_delivery(j)<>'cancel' THEN RAISE EXCEPTION 'Later response ignored'; END IF;
  IF has_function_privilege('authenticated','public.refresh_fabi_agreed_reminder_context()','EXECUTE') THEN RAISE EXCEPTION 'Privilege leak'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: reminder survives FAQ/handoff, fresh context, lease fencing, queued invalidation, no ambiguous resend, scope/permissions' AS verificacao;
