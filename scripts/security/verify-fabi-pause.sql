-- Transactional verification: execute after migration inside BEGIN, always ROLLBACK.
SET LOCAL request.jwt.claims='{"role":"service_role"}';
DO $$
DECLARE cfg public.whatsapp_config%ROWTYPE; other_cfg public.whatsapp_config%ROWTYPE;
  op public.event_sales_operations%ROWTYPE; ct uuid; cv uuid; dl uuid; cm uuid; other_ct uuid; other_cv uuid;
  f public.event_sales_followups%ROWTYPE; newer public.event_sales_followups%ROWTYPE;
  paused timestamptz; job_id uuid; token uuid; outcome text; later_message uuid;
BEGIN
  SELECT * INTO STRICT cfg FROM public.whatsapp_config WHERE account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3' LIMIT 1;
  SELECT * INTO STRICT other_cfg FROM public.whatsapp_config WHERE account_id='3521eb49-6d9e-486c-9340-c401e0fe54bf' LIMIT 1;
  SELECT * INTO STRICT op FROM public.event_sales_operations WHERE account_id=cfg.account_id LIMIT 1;
  IF EXISTS(SELECT 1 FROM public.event_sales_followups WHERE account_id=cfg.account_id AND status IN ('pending','sending','queued'))
    THEN RAISE EXCEPTION 'Verification requires no active real followups'; END IF;
  -- These changes are transaction-local, never visible to the running worker.
  UPDATE public.event_sales_operations SET whatsapp_config_id=cfg.id,status='running',ai_enabled=true,
    send_after='00:00',send_before='23:59:59' WHERE id=op.id;
  UPDATE public.whatsapp_config SET provider_status='connected',provider_desired_state='connected' WHERE id=cfg.id;
  INSERT INTO public.contacts(account_id,user_id,name,phone) VALUES(cfg.account_id,cfg.user_id,'ROLLBACK PAUSE PROBE','559900000000000') RETURNING id INTO ct;
  INSERT INTO public.conversations(account_id,user_id,contact_id,whatsapp_config_id) VALUES(cfg.account_id,cfg.user_id,ct,cfg.id) RETURNING id INTO cv;
  INSERT INTO public.deals(account_id,user_id,pipeline_id,stage_id,contact_id,conversation_id,title,value,currency,status)
    VALUES(cfg.account_id,cfg.user_id,op.pipeline_id,(op.stage_ids->>'link_sent')::uuid,ct,cv,'ROLLBACK PAUSE PROBE',0,'BRL','open') RETURNING id INTO dl;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider_direction,created_at)
    VALUES(cv,'customer','text','probe','delivered','customer_inbound',now()-interval '10 minutes') RETURNING id INTO cm;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider_direction,created_at)
    VALUES(cv,'agent','text','human probe','sent','phone_outbound',now()-interval '5 minutes');
  SELECT ai_paused_until INTO paused FROM public.conversations WHERE id=cv;
  IF paused IS DISTINCT FROM now()+interval '25 minutes' THEN RAISE EXCEPTION 'Phone pause duration incorrect'; END IF;
  IF EXISTS(SELECT 1 FROM public.claim_fabi_followup(cfg.account_id)) THEN RAISE EXCEPTION 'Claimed during human pause'; END IF;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider_direction,created_at)
    VALUES(cv,'customer','text','customer during pause','delivered','customer_inbound',now()-interval '4 minutes') RETURNING id INTO later_message;
  INSERT INTO public.event_sales_inbound_jobs(account_id,operation_id,conversation_id,message_id)
    VALUES(cfg.account_id,op.id,cv,later_message) ON CONFLICT(message_id) DO NOTHING;
  UPDATE public.event_sales_inbound_jobs SET status='processing',attempts=attempts+1,locked_at=now(),locked_by='rollback-probe'
    WHERE message_id=later_message;
  IF NOT EXISTS(SELECT 1 FROM public.event_sales_inbound_jobs WHERE message_id=later_message AND status='queued'
    AND attempts=0 AND locked_by IS NULL AND available_at>=paused) THEN RAISE EXCEPTION 'Paused inbound consumed attempt'; END IF;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider_direction)
    VALUES(cv,'agent','text','automatic echo','sent','crm_outbound');
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status)
    VALUES(cv,'agent','text','legacy automatic echo','sent');
  IF (SELECT ai_paused_until FROM public.conversations WHERE id=cv) IS DISTINCT FROM paused THEN RAISE EXCEPTION 'AI echo extended pause'; END IF;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider_direction,human_intervention)
    VALUES(cv,'agent','text','manual CRM','sending','crm_outbound',true);
  IF (SELECT ai_paused_until FROM public.conversations WHERE id=cv) IS DISTINCT FROM now()+interval '30 minutes' THEN RAISE EXCEPTION 'CRM did not renew pause'; END IF;
  IF (SELECT status FROM public.event_sales_inbound_jobs WHERE message_id=later_message)<>'cancelled'
    THEN RAISE EXCEPTION 'Human did not revoke old inbound'; END IF;
  INSERT INTO public.contacts(account_id,user_id,name,phone) VALUES(other_cfg.account_id,other_cfg.user_id,'ROLLBACK OTHER ACCOUNT','559900000000001') RETURNING id INTO other_ct;
  INSERT INTO public.conversations(account_id,user_id,contact_id,whatsapp_config_id) VALUES(other_cfg.account_id,other_cfg.user_id,other_ct,other_cfg.id) RETURNING id INTO other_cv;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider_direction)
    VALUES(other_cv,'agent','text','other account','sent','phone_outbound');
  IF (SELECT ai_paused_until FROM public.conversations WHERE id=other_cv) IS NOT NULL THEN RAISE EXCEPTION 'Changed Kleisso'; END IF;
  BEGIN
    PERFORM public.claim_fabi_followup(other_cfg.account_id); RAISE EXCEPTION 'Foreign account accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Fabi service scope required' THEN RAISE; END IF; END;
  UPDATE public.conversations SET ai_paused_until=now()-interval '1 minute',ai_last_human_at=now()-interval '31 minutes' WHERE id=cv;
  UPDATE public.event_sales_followups SET due_at=now()-interval '1 second' WHERE conversation_id=cv;
  SELECT * INTO STRICT f FROM public.claim_fabi_followup(cfg.account_id);
  IF f.attempts<>1 OR f.claim_token IS NULL THEN RAISE EXCEPTION 'Lease missing'; END IF;
  UPDATE public.conversations SET ai_autoreply_disabled=true,assigned_agent_id=cfg.user_id WHERE id=cv;
  IF public.fabi_followup_reason(f.id)<>'human_handoff' THEN RAISE EXCEPTION 'Permanent handoff ignored'; END IF;
  UPDATE public.conversations SET ai_autoreply_disabled=false,assigned_agent_id=NULL WHERE id=cv;
  UPDATE public.deals SET stage_id=(op.stage_ids->>'payment_pending')::uuid WHERE id=dl;
  IF public.fabi_followup_reason(f.id)<>'paid_or_closed' THEN RAISE EXCEPTION 'Payment pending ignored'; END IF;
  UPDATE public.deals SET stage_id=(op.stage_ids->>'link_sent')::uuid WHERE id=dl;
  IF EXISTS(SELECT 1 FROM public.claim_fabi_followup(cfg.account_id)) THEN RAISE EXCEPTION 'Duplicate claim'; END IF;
  PERFORM public.finish_fabi_followup_attempt(f.id,f.claim_token,'retry','test_network');
  IF NOT EXISTS(SELECT 1 FROM public.event_sales_followups WHERE id=f.id AND status='pending' AND due_at>=now()+interval '60 seconds') THEN RAISE EXCEPTION 'Retry backoff lost'; END IF;
  UPDATE public.event_sales_followups SET due_at=now()-interval '1 second' WHERE id=f.id;
  SELECT * INTO STRICT newer FROM public.claim_fabi_followup(cfg.account_id);
  IF public.finish_fabi_followup_attempt(f.id,f.claim_token,'failed','stale') THEN RAISE EXCEPTION 'Stale lease accepted'; END IF;
  outcome:=public.queue_fabi_followup(newer.id,newer.claim_token,'Ficou alguma dúvida sobre o Pix?');
  IF outcome<>'queued' THEN RAISE EXCEPTION 'Queue failed: %',outcome; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.conversations WHERE id=f.conversation_id
    AND last_message_text='Ficou alguma dúvida sobre o Pix?' AND last_message_at IS NOT NULL)
    THEN RAISE EXCEPTION 'Inbox preview not updated'; END IF;
  PERFORM public.queue_fabi_followup(newer.id,newer.claim_token,'second submission');
  IF (SELECT last_message_text FROM public.conversations WHERE id=f.conversation_id)<>'Ficou alguma dúvida sobre o Pix?'
    THEN RAISE EXCEPTION 'Repeated queue changed preview'; END IF;
  IF (SELECT count(*) FROM public.mirror_outbound_jobs WHERE event_sales_followup_id=f.id)<>1 THEN RAISE EXCEPTION 'Duplicate outbound'; END IF;
  SELECT id INTO STRICT job_id FROM public.mirror_outbound_jobs WHERE event_sales_followup_id=f.id;
  IF public.authorize_fabi_delivery(job_id)<>'allowed' THEN RAISE EXCEPTION 'Eligible delivery rejected'; END IF;
  UPDATE public.mirror_outbound_jobs SET status='processing',attempts=1,claimed_at=now()-interval '3 minutes' WHERE id=job_id;
  PERFORM public.recover_fabi_deliveries();
  IF NOT EXISTS(SELECT 1 FROM public.mirror_outbound_jobs WHERE id=job_id AND status='queued' AND event_sales_retry_at>now())
    THEN RAISE EXCEPTION 'Pre-socket crash not retried'; END IF;
  UPDATE public.mirror_outbound_jobs SET status='processing',claimed_at=now() WHERE id=job_id;
  IF public.begin_fabi_delivery(job_id)<>'allowed' THEN RAISE EXCEPTION 'Socket boundary rejected'; END IF;
  IF public.begin_fabi_delivery(job_id)<>'cancel' THEN RAISE EXCEPTION 'Duplicate socket start'; END IF;
  UPDATE public.mirror_outbound_jobs SET claimed_at=now()-interval '3 minutes' WHERE id=job_id;
  PERFORM public.recover_fabi_deliveries();
  IF NOT EXISTS(SELECT 1 FROM public.mirror_outbound_jobs WHERE id=job_id AND status='failed' AND last_error='delivery_uncertain_manual_review')
    THEN RAISE EXCEPTION 'Ambiguous delivery was replayed'; END IF;
  -- ACK reconciliation uses one transaction. Restore fixture state afterward.
  UPDATE public.event_sales_followups SET status='queued' WHERE id=f.id;
  UPDATE public.mirror_outbound_jobs SET status='sent',provider_message_id='rollback-ack',completed_at=now() WHERE id=job_id;
  IF (SELECT status FROM public.messages WHERE id=(SELECT message_id FROM public.mirror_outbound_jobs WHERE id=job_id))<>'sent'
    OR (SELECT status FROM public.event_sales_followups WHERE id=f.id)<>'sent' THEN RAISE EXCEPTION 'ACK receipt not atomic'; END IF;
  UPDATE public.event_sales_followups SET status='queued' WHERE id=f.id;
  UPDATE public.mirror_outbound_jobs SET status='queued',event_sales_socket_started_at=NULL,event_sales_retry_at=NULL,provider_message_id=NULL WHERE id=job_id;
  UPDATE public.event_sales_operations SET send_after='23:59:58',send_before='23:59:59' WHERE id=op.id;
  IF public.authorize_fabi_delivery(job_id)<>'wait' THEN RAISE EXCEPTION 'Ignored delivery hours'; END IF;
  UPDATE public.event_sales_operations SET send_after='00:00',send_before='23:59:59' WHERE id=op.id;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider_direction)
    VALUES(cv,'agent','text','human before delivery','sent','phone_outbound');
  IF public.authorize_fabi_delivery(job_id)<>'cancel' THEN RAISE EXCEPTION 'Sent after human takeover'; END IF;
  IF (SELECT status FROM public.event_sales_followups WHERE id=f.id)<>'pending' THEN RAISE EXCEPTION 'Human resume lost'; END IF;
  UPDATE public.conversations SET ai_paused_until=now()-interval '1 minute',ai_last_human_at=now()-interval '31 minutes' WHERE id=cv;
  UPDATE public.event_sales_followups SET due_at=now()-interval '1 second',attempts=4 WHERE id=f.id;
  SELECT * INTO STRICT f FROM public.claim_fabi_followup(cfg.account_id);
  PERFORM public.finish_fabi_followup_attempt(f.id,f.claim_token,'retry','exhausted');
  IF (SELECT status FROM public.event_sales_followups WHERE id=f.id)<>'failed' THEN RAISE EXCEPTION 'Infinite retries'; END IF;
  UPDATE public.event_sales_followups SET status='pending',attempts=0,due_at=now()-interval '1 second' WHERE id=f.id;
  INSERT INTO public.event_sales_opt_outs(account_id,contact_id,reason) VALUES(cfg.account_id,ct,'probe');
  IF EXISTS(SELECT 1 FROM public.claim_fabi_followup(cfg.account_id)) THEN RAISE EXCEPTION 'Opt-out claimed'; END IF;
  IF (SELECT status FROM public.event_sales_followups WHERE id=f.id)<>'cancelled' THEN RAISE EXCEPTION 'Opt-out not terminal'; END IF;
  IF has_function_privilege('anon','public.claim_fabi_followup(uuid)','EXECUTE') OR
    has_function_privilege('authenticated','public.queue_fabi_followup(uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'Function access leak'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: pausa humana, renovacao, isolamento, contexto, retry, lease, idempotencia, horario, cancelamento e opt-out; rollback completo' AS verificacao;
