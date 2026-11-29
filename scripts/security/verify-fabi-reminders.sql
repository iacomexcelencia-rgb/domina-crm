BEGIN;
SET LOCAL request.jwt.claims='{"role":"service_role"}';
DO $$
DECLARE cfg public.whatsapp_config%ROWTYPE; op public.event_sales_operations%ROWTYPE;
  ct uuid; cv uuid; dl uuid; f public.event_sales_followups%ROWTYPE; j uuid; msg uuid;
  agreed timestamptz; past_agreed timestamptz; source_at timestamptz; outcome text;
BEGIN
  SELECT * INTO STRICT cfg FROM public.whatsapp_config WHERE account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3' LIMIT 1;
  SELECT * INTO STRICT op FROM public.event_sales_operations WHERE account_id=cfg.account_id LIMIT 1;
  UPDATE public.event_sales_operations SET whatsapp_config_id=cfg.id,status='running',ai_enabled=true,send_after='00:00',send_before='23:59:59' WHERE id=op.id;
  UPDATE public.whatsapp_config SET provider_status='connected',provider_desired_state='connected' WHERE id=cfg.id;
  INSERT INTO public.contacts(account_id,user_id,name,phone) VALUES(cfg.account_id,cfg.user_id,'ROLLBACK REMINDER PROBE','559900000000021') RETURNING id INTO ct;
  INSERT INTO public.conversations(account_id,user_id,contact_id,whatsapp_config_id) VALUES(cfg.account_id,cfg.user_id,ct,cfg.id) RETURNING id INTO cv;
  INSERT INTO public.deals(account_id,user_id,pipeline_id,stage_id,contact_id,conversation_id,title,value,currency,status)
    VALUES(cfg.account_id,cfg.user_id,op.pipeline_id,(op.stage_ids->>'link_sent')::uuid,ct,cv,'ROLLBACK REMINDER PROBE',1428,'BRL','open') RETURNING id INTO dl;
  source_at:=now()-interval '3 minutes';
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,created_at)
    VALUES(cv,'customer','text','me lembra depois','delivered',source_at);
  agreed:=((now() AT TIME ZONE 'America/Fortaleza')::date+7+time '10:00') AT TIME ZONE 'America/Fortaleza';
  UPDATE public.deals SET event_sales_context=jsonb_build_object('commitment',jsonb_build_object('status','offered','consent',false,'dueAt',agreed,'key','fixture','request','teste')) WHERE id=dl;
  INSERT INTO public.event_sales_followups(operation_id,account_id,deal_id,conversation_id,contact_id,step,due_at,source_inbound_at)
    VALUES(op.id,cfg.account_id,dl,cv,ct,1,now()+interval '2 hours',source_at);
  IF EXISTS(SELECT 1 FROM public.event_sales_followups WHERE conversation_id=cv) THEN RAISE EXCEPTION 'Unaccepted reminder scheduled'; END IF;
  UPDATE public.deals SET event_sales_context=jsonb_set(event_sales_context,'{commitment,status}','"scheduled"') ||
    jsonb_build_object('commitment',(event_sales_context->'commitment')||jsonb_build_object('status','scheduled','consent',true)) WHERE id=dl;
  -- Real successful-delivery finalization must create exactly one agreed reminder, no 20h followup.
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status) VALUES(cv,'agent','text','Combinado','sent') RETURNING id INTO msg;
  INSERT INTO public.mirror_outbound_jobs(account_id,whatsapp_config_id,conversation_id,contact_id,message_id,recipient_phone,content_type,content_text,status,
    event_sales_operation_id,event_sales_deal_id,event_sales_source_inbound_at,event_sales_schedule_followups)
    VALUES(cfg.account_id,cfg.id,cv,ct,msg,'559900000000021','text','Combinado','sent',op.id,dl,source_at,true) RETURNING id INTO j;
  PERFORM public.finalize_event_sales_reply(j); PERFORM public.finalize_event_sales_reply(j);
  SELECT * INTO STRICT f FROM public.event_sales_followups WHERE conversation_id=cv;
  IF f.reminder_at IS DISTINCT FROM agreed OR f.due_at IS DISTINCT FROM agreed OR f.step<>1 THEN RAISE EXCEPTION 'Wrong appointment'; END IF;
  IF public.fabi_followup_reason(f.id)<>'human_pause' THEN RAISE EXCEPTION 'Early reminder allowed'; END IF;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider_direction)
    VALUES(cv,'agent','text','Atendimento humano','sent','phone_outbound');
  IF (SELECT due_at FROM public.event_sales_followups WHERE id=f.id)<agreed THEN RAISE EXCEPTION 'Human pause anticipated reminder'; END IF;
  UPDATE public.conversations SET ai_paused_until=NULL,ai_last_human_at=NULL WHERE id=cv;
  -- A due agreed reminder remains eligible even when the source inbound is older than 24h.
  past_agreed:=((now() AT TIME ZONE 'America/Fortaleza')::date+time '09:00') AT TIME ZONE 'America/Fortaleza';
  IF past_agreed>now() THEN past_agreed:=past_agreed-interval '14 hours'; END IF;
  UPDATE public.deals SET event_sales_context=jsonb_set(event_sales_context,'{commitment,dueAt}',to_jsonb(past_agreed)) WHERE id=dl;
  UPDATE public.messages SET created_at=now()-interval '2 days' WHERE conversation_id=cv AND sender_type='customer';
  UPDATE public.event_sales_followups SET reminder_at=past_agreed,due_at=past_agreed,source_inbound_at=now()-interval '2 days',
    status='sending',claim_token=gen_random_uuid(),claimed_at=now(),context_human_at=NULL WHERE id=f.id RETURNING * INTO f;
  IF public.fabi_followup_reason(f.id)<>'allowed' THEN RAISE EXCEPTION 'Agreed reminder expired with source'; END IF;
  outcome:=public.queue_fabi_followup(f.id,f.claim_token,'Oi! Como combinamos, posso ajudar com a compra?');
  IF outcome<>'queued' THEN RAISE EXCEPTION 'Queue rejected: %',outcome; END IF;
  SELECT id INTO STRICT j FROM public.mirror_outbound_jobs WHERE event_sales_followup_id=f.id;
  IF (SELECT event_sales_expires_at FROM public.mirror_outbound_jobs WHERE id=j) IS DISTINCT FROM past_agreed+interval '24 hours'
    OR public.authorize_fabi_delivery(j)<>'allowed' THEN RAISE EXCEPTION 'Socket expiry incorrect'; END IF;
  PERFORM public.queue_fabi_followup(f.id,f.claim_token,'Duplicate');
  IF (SELECT count(*) FROM public.mirror_outbound_jobs WHERE event_sales_followup_id=f.id)<>1 THEN RAISE EXCEPTION 'Duplicate queue'; END IF;
  UPDATE public.deals SET event_sales_context=jsonb_set(event_sales_context,'{commitment,status}','"declined"') WHERE id=dl;
  IF public.authorize_fabi_delivery(j)<>'cancel' THEN RAISE EXCEPTION 'Cancelled reminder still eligible'; END IF;
  IF has_function_privilege('authenticated','public.guard_fabi_purchase_reminder()','EXECUTE')
    OR has_function_privilege('anon','public.fabi_followup_reason(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Privilege leak'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: agreed date, consent, single reminder, delivery ACK, future pause, >24h, socket guard, duplicate prevention, cancellation, privileges; rollback completo' AS verificacao;
