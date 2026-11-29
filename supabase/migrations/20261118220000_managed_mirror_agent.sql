BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION domina_private.guard_managed_channel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF (NEW.provider IS DISTINCT FROM 'baileys' OR NEW.provider_mode IS DISTINCT FROM 'mirror') AND
     EXISTS (SELECT 1 FROM public.managed_service_contracts WHERE account_id=NEW.account_id) THEN
    RAISE EXCEPTION 'Esta operação usa o DOMINA Mirror' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER managed_channel_provider BEFORE INSERT OR UPDATE OF account_id,provider,provider_mode ON public.whatsapp_config
  FOR EACH ROW EXECUTE FUNCTION domina_private.guard_managed_channel();
REVOKE ALL ON FUNCTION domina_private.guard_managed_channel() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.mirror_outbound_jobs ADD COLUMN managed_reply_event_id uuid REFERENCES public.mirror_inbound_events(id);
CREATE UNIQUE INDEX managed_reply_once ON public.mirror_outbound_jobs(managed_reply_event_id) WHERE managed_reply_event_id IS NOT NULL;

-- Recheck the current channel, conversation, consent and configuration at enqueue time.
-- The receipt lock and unique event keep a retried delivery from producing two replies.
CREATE FUNCTION public.finish_managed_mirror_reply(p_event uuid,p_worker uuid,p_conversation uuid,p_body text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  e public.mirror_inbound_events%ROWTYPE;
  c public.conversations%ROWTYPE;
  inbound public.messages%ROWTYPE;
  max_replies integer;
  phone text;
  msg uuid;
BEGIN
  SELECT * INTO STRICT e FROM public.mirror_inbound_events WHERE id=p_event AND kind='message'
    AND status='processing' AND locked_by=p_worker FOR UPDATE;
  IF EXISTS(SELECT 1 FROM public.mirror_outbound_jobs WHERE managed_reply_event_id=e.id) THEN RETURN; END IF;
  SELECT * INTO STRICT c FROM public.conversations WHERE id=p_conversation AND account_id=e.account_id
    AND whatsapp_config_id=e.whatsapp_config_id FOR UPDATE;
  SELECT * INTO STRICT inbound FROM public.messages WHERE mirror_inbound_event_id=e.id AND conversation_id=c.id
    AND sender_type='customer' AND content_type='text';
  SELECT ai.auto_reply_max_per_conversation INTO max_replies
    FROM public.ai_configs ai JOIN public.managed_service_contracts m ON m.account_id=ai.account_id
    JOIN public.accounts a ON a.id=m.account_id
    JOIN public.whatsapp_config w ON w.account_id=a.id AND w.id=e.whatsapp_config_id
    WHERE a.id=c.account_id AND a.mirror_send_enabled AND a.billing_status='active'
      AND ai.is_active AND ai.auto_reply_enabled AND w.provider='baileys' AND w.provider_mode='mirror'
      AND w.provider_desired_state='connected';
  IF max_replies IS NULL OR c.assigned_agent_id IS NOT NULL OR c.ai_autoreply_disabled
    OR coalesce(c.ai_reply_count,0)>=max_replies OR inbound.created_at < now()-interval '24 hours' THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM public.messages WHERE conversation_id=c.id AND created_at>=inbound.created_at
      AND id<>inbound.id AND (sender_type='customer' OR human_intervention OR provider_direction='phone_outbound'))
    OR EXISTS(SELECT 1 FROM public.event_sales_opt_outs WHERE account_id=c.account_id AND contact_id=c.contact_id) THEN RETURN; END IF;
  IF nullif(btrim(p_body),'') IS NULL THEN
    UPDATE public.conversations SET ai_autoreply_disabled=true WHERE id=c.id;
    RETURN;
  END IF;
  SELECT phone_normalized INTO STRICT phone FROM public.contacts WHERE id=c.contact_id AND account_id=c.account_id;
  IF nullif(phone,'') IS NULL THEN RETURN; END IF;
  INSERT INTO public.messages(conversation_id,sender_type,content_type,content_text,status,provider,provider_direction)
    VALUES(c.id,'bot','text',p_body,'sending','baileys','crm_outbound') RETURNING id INTO msg;
  INSERT INTO public.mirror_outbound_jobs(account_id,whatsapp_config_id,conversation_id,message_id,contact_id,
    recipient_phone,content_type,content_text,status,managed_reply_event_id)
    VALUES(c.account_id,e.whatsapp_config_id,c.id,msg,c.contact_id,phone,'text',p_body,'queued',e.id);
  UPDATE public.conversations SET last_message_text=p_body,last_message_at=now(),updated_at=now(),
    ai_reply_count=coalesce(ai_reply_count,0)+1 WHERE id=c.id;
END $$;
REVOKE ALL ON FUNCTION public.finish_managed_mirror_reply(uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_managed_mirror_reply(uuid,uuid,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
