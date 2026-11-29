-- Record the transfer and both Mirror outbox entries in the same transaction.
-- This function is called only by Fabi's automated handoff paths.
CREATE FUNCTION public.record_fabi_handoff(
  p_operation_id uuid, p_conversation_id uuid, p_source_at timestamptz, p_reason text
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  c public.conversations%ROWTYPE;
  o public.event_sales_operations%ROWTYPE;
  recipient record;
  target_contact uuid;
  target_conversation uuid;
  alert_id uuid;
  alert_text text;
BEGIN
  IF NOT public.is_service_role_request() THEN
    RAISE EXCEPTION 'service_role required';
  END IF;
  IF p_source_at IS NULL OR p_reason IS NULL
    OR p_reason NOT IN ('team_support', 'payment_review', 'automation_failure') THEN
    RAISE EXCEPTION 'invalid handoff details';
  END IF;

  SELECT * INTO o FROM public.event_sales_operations
  WHERE id = p_operation_id AND id = '58384ca9-a7e3-4953-91af-52747baafa31'
    AND account_id = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
  IF o.id IS NULL THEN RETURN false; END IF;

  -- Each transfer may update the same two team conversations.
  PERFORM pg_advisory_xact_lock(hashtextextended('fabi-handoff:' || o.id::text, 0));
  SELECT * INTO c FROM public.conversations
  WHERE id = p_conversation_id AND account_id = o.account_id
    AND whatsapp_config_id = o.whatsapp_config_id
  FOR UPDATE;
  IF c.id IS NULL OR c.assigned_agent_id IS NOT NULL OR c.ai_autoreply_disabled
    OR c.ai_last_human_at >= p_source_at OR c.ai_paused_until > now() THEN
    RETURN false;
  END IF;

  UPDATE public.conversations SET assigned_agent_id = o.created_by,
    ai_autoreply_disabled = true
  WHERE id = c.id AND account_id = o.account_id;

  -- The handoff remains valid when the channel cannot send WhatsApp alerts.
  IF NOT EXISTS (
    SELECT 1 FROM public.whatsapp_config w JOIN public.accounts a ON a.id = w.account_id
    WHERE w.id = o.whatsapp_config_id AND w.account_id = o.account_id
      AND w.provider = 'baileys' AND a.mirror_send_enabled
  ) THEN
    RAISE LOG 'fabi_handoff_mirror_unavailable: %', c.id;
    RETURN true;
  END IF;

  alert_text := 'Fabi encaminhou um atendimento do Sergipe Summit para a equipe.'
    || chr(10) || CASE p_reason
      WHEN 'payment_review' THEN 'Motivo: conferir um possível comprovante de pagamento.'
      WHEN 'automation_failure' THEN 'Motivo: a resposta automática não pôde ser concluída.'
      ELSE 'Motivo: o atendimento precisa da equipe.'
    END
    || chr(10) || 'Abrir conversa no DOMINA: https://dominacrm.vercel.app/inbox?c=' || c.id;

  -- Fixed internal destinations. Never read a destination from the customer or the model.
  FOR recipient IN SELECT * FROM (VALUES
    ('5579991189938', 'Samuel'),
    ('5579991206162', 'Bárbara')
  ) AS team(phone, name) ORDER BY phone LOOP
    -- A team member can use the same channel for their own conversation.
    -- In that case the other team member still receives the internal notice.
    IF EXISTS (SELECT 1 FROM public.contacts WHERE id = c.contact_id AND account_id = o.account_id
        AND phone_normalized IN (recipient.phone, substr(recipient.phone, 3))) THEN
      CONTINUE;
    END IF;
    SELECT id INTO target_contact FROM public.contacts WHERE account_id = o.account_id
      AND phone_normalized IN (recipient.phone, substr(recipient.phone, 3))
      ORDER BY (phone_normalized = recipient.phone) DESC LIMIT 1;
    IF target_contact IS NULL THEN
      INSERT INTO public.contacts (account_id, user_id, phone, name)
        VALUES (o.account_id, o.created_by, recipient.phone, recipient.name)
        ON CONFLICT (account_id, phone_normalized) WHERE phone_normalized <> '' DO NOTHING
        RETURNING id INTO target_contact;
      IF target_contact IS NULL THEN
        SELECT id INTO STRICT target_contact FROM public.contacts
          WHERE account_id = o.account_id AND phone_normalized = recipient.phone;
      END IF;
    END IF;

    INSERT INTO public.conversations (account_id, user_id, contact_id, whatsapp_config_id,
      ai_autoreply_disabled, last_message_text, last_message_at)
    VALUES (o.account_id, o.created_by, target_contact, o.whatsapp_config_id, true, alert_text, now())
    ON CONFLICT (account_id, whatsapp_config_id, contact_id) DO NOTHING
    RETURNING id INTO target_conversation;
    IF target_conversation IS NULL THEN
      SELECT id INTO STRICT target_conversation FROM public.conversations
        WHERE account_id = o.account_id AND contact_id = target_contact
          AND whatsapp_config_id = o.whatsapp_config_id;
    END IF;

    INSERT INTO public.messages (conversation_id, sender_type, content_type, content_text,
      status, provider, provider_direction, human_intervention)
    VALUES (target_conversation, 'agent', 'text', alert_text, 'sending', 'baileys', 'crm_outbound', false)
    RETURNING id INTO alert_id;

    INSERT INTO public.mirror_outbound_jobs (account_id, whatsapp_config_id, conversation_id,
      message_id, contact_id, recipient_phone, content_type, content_text, status)
    VALUES (o.account_id, o.whatsapp_config_id, target_conversation,
      alert_id, target_contact, recipient.phone, 'text', alert_text, 'queued');

    UPDATE public.conversations SET last_message_text = alert_text, last_message_at = now(), updated_at = now()
      WHERE id = target_conversation AND account_id = o.account_id AND
        (last_message_at IS NULL OR last_message_at <= now());
  END LOOP;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.record_fabi_handoff(uuid, uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_fabi_handoff(uuid, uuid, timestamptz, text) TO service_role;

-- A stored legacy edit without readable content cannot cancel a prepared reply.
CREATE OR REPLACE FUNCTION public.authorize_fabi_delivery(p_job_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE j public.mirror_outbound_jobs%ROWTYPE; c public.conversations%ROWTYPE; reason text;
BEGIN
  IF NOT public.is_service_role_request() THEN RAISE EXCEPTION 'service_role required'; END IF;
  SELECT * INTO j FROM public.mirror_outbound_jobs WHERE id=p_job_id;
  IF NOT FOUND THEN RETURN 'cancel'; END IF;
  IF j.account_id<>'871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid OR j.event_sales_operation_id IS NULL THEN RETURN 'allowed'; END IF;
  IF j.status NOT IN ('queued','processing') THEN RETURN 'cancel'; END IF;
  SELECT * INTO c FROM public.conversations WHERE id=j.conversation_id AND account_id=j.account_id;
  IF c.id IS NULL OR c.ai_last_human_at>=j.created_at THEN RETURN 'cancel'; END IF;
  IF j.event_sales_followup_id IS NULL AND c.ai_last_human_at>=j.event_sales_source_inbound_at THEN RETURN 'cancel'; END IF;
  IF c.ai_paused_until>now() THEN RETURN 'wait'; END IF;
  IF (c.assigned_agent_id IS NOT NULL OR c.ai_autoreply_disabled) AND NOT j.event_sales_handoff_ack THEN RETURN 'cancel'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.event_sales_operations WHERE id=j.event_sales_operation_id
    AND account_id=j.account_id AND status='running' AND ai_enabled AND whatsapp_config_id=j.whatsapp_config_id)
    OR EXISTS(SELECT 1 FROM public.event_sales_opt_outs WHERE account_id=j.account_id AND contact_id=j.contact_id)
    OR coalesce(j.event_sales_expires_at,'-infinity')<=now() THEN RETURN 'cancel'; END IF;
  IF EXISTS(SELECT 1 FROM public.messages WHERE conversation_id=c.id AND sender_type='customer'
    AND created_at>j.event_sales_source_inbound_at
    AND content_type NOT IN ('reaction', 'protocol', 'system')
    AND (content_type NOT IN ('text', 'unknown') OR NULLIF(BTRIM(content_text), '') IS NOT NULL)) THEN RETURN 'cancel'; END IF;
  IF j.event_sales_followup_id IS NOT NULL THEN
    IF NOT EXISTS(SELECT 1 FROM public.event_sales_followups WHERE id=j.event_sales_followup_id AND status='queued') THEN RETURN 'cancel'; END IF;
    reason:=public.fabi_followup_reason(j.event_sales_followup_id);
    IF reason IN ('human_pause','outside_hours','channel_offline','previous_step_wait','operation_disabled') THEN RETURN 'wait'; END IF;
    IF reason<>'allowed' THEN RETURN 'cancel'; END IF;
  END IF;
  RETURN 'allowed';
END $$;
