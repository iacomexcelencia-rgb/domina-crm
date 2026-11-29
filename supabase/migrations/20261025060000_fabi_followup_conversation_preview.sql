BEGIN;

-- Keep the atomic follow-up queue in sync with the inbox and the existing
-- outbound/Flow arbitration. No historical messages or customer data change.
CREATE OR REPLACE FUNCTION public.queue_fabi_followup(p_id uuid,p_token uuid,p_text text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE f public.event_sales_followups%ROWTYPE; c public.conversations%ROWTYPE;
  o public.event_sales_operations%ROWTYPE; message_uuid uuid; reason text; phone text;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO f FROM public.event_sales_followups WHERE id=p_id
    AND account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  SELECT * INTO c FROM public.conversations WHERE id=f.conversation_id AND account_id=f.account_id FOR UPDATE;
  SELECT * INTO f FROM public.event_sales_followups WHERE id=p_id
    AND account_id=c.account_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF f.status IN ('queued','sent') THEN RETURN f.status; END IF;
  IF f.status<>'sending' OR f.claim_token IS DISTINCT FROM p_token THEN RETURN 'claim_changed'; END IF;
  reason:=public.fabi_followup_reason(f.id);
  IF reason<>'allowed' THEN RETURN reason; END IF;
  IF c.ai_last_human_at IS DISTINCT FROM f.context_human_at THEN RETURN 'context_changed'; END IF;
  IF length(trim(p_text)) NOT BETWEEN 1 AND 1200 OR p_text~*'https?://' THEN RAISE EXCEPTION 'Invalid followup text'; END IF;
  SELECT * INTO o FROM public.event_sales_operations WHERE id=f.operation_id AND account_id=f.account_id;
  SELECT regexp_replace(coalesce(contacts.phone,''),'[^0-9]','','g') INTO phone
    FROM public.contacts WHERE id=f.contact_id AND account_id=f.account_id;
  IF phone IS NULL OR length(phone)<10 THEN RETURN 'invalid_recipient'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.accounts WHERE id=f.account_id AND mirror_send_enabled)
    THEN RETURN 'send_disabled'; END IF;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider,provider_direction)
    VALUES(c.id,'agent','text',trim(p_text),'sending','baileys','crm_outbound') RETURNING id INTO message_uuid;
  INSERT INTO public.mirror_outbound_jobs(account_id,whatsapp_config_id,conversation_id,contact_id,message_id,recipient_phone,
    content_type,content_text,status,event_sales_operation_id,event_sales_followup_id,event_sales_source_inbound_at,event_sales_expires_at)
    VALUES(f.account_id,c.whatsapp_config_id,c.id,f.contact_id,message_uuid,phone,'text',trim(p_text),'queued',
      f.operation_id,f.id,f.source_inbound_at,f.source_inbound_at+interval '24 hours');
  UPDATE public.conversations SET last_message_text=trim(p_text),last_message_at=now(),updated_at=now()
    WHERE id=c.id AND account_id=f.account_id;
  UPDATE public.flow_runs SET status='paused_by_agent',ended_at=now(),end_reason='agent_replied'
    WHERE account_id=f.account_id AND contact_id=f.contact_id AND status='active';
  UPDATE public.event_sales_followups SET status='queued',claimed_at=NULL,claim_token=NULL,error_message=NULL WHERE id=f.id;
  RETURN 'queued';
END $$;
REVOKE ALL ON FUNCTION public.queue_fabi_followup(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.queue_fabi_followup(uuid,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
