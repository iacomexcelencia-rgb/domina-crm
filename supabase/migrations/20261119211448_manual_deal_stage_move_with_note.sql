BEGIN;
SET LOCAL lock_timeout = '5s';

-- Additive manual-UI endpoint. No triggers, table policies, agent APIs or
-- automatic transition paths are changed by this migration.
CREATE FUNCTION public.move_deal_manually(
  p_deal_id uuid,
  p_expected_stage_id uuid,
  p_target_stage_id uuid,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_account uuid := public.session_company_for_role('agent');
  v_pipeline uuid;
  v_contact uuid;
  v_stage uuid;
  v_from text;
  v_to text;
  v_note text := NULLIF(btrim(p_note), '');
  v_record text;
  v_author text;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_account IS NULL THEN
    RAISE EXCEPTION 'Sem permissão para mover este negócio.' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_note) > 2000 THEN
    RAISE EXCEPTION 'A observação deve ter até 2000 caracteres.' USING ERRCODE = '22023';
  END IF;

  SELECT d.pipeline_id, d.contact_id, d.stage_id
    INTO v_pipeline, v_contact, v_stage
    FROM public.deals d
    WHERE d.id = p_deal_id AND d.account_id = v_account
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Negócio não encontrado nesta empresa.' USING ERRCODE = '42501';
  END IF;
  IF v_stage IS DISTINCT FROM p_expected_stage_id THEN
    RAISE EXCEPTION 'A etapa foi atualizada por outro atendimento. Confira o card antes de transferir.' USING ERRCODE = '40001';
  END IF;
  IF p_target_stage_id IS NULL OR v_stage = p_target_stage_id THEN
    RAISE EXCEPTION 'Escolha uma etapa de destino diferente.' USING ERRCODE = '22023';
  END IF;
  SELECT s.name INTO v_to FROM public.pipeline_stages s
    WHERE s.id = p_target_stage_id AND s.pipeline_id = v_pipeline;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A etapa de destino não pertence a este funil.' USING ERRCODE = '22023';
  END IF;
  SELECT s.name INTO v_from FROM public.pipeline_stages s WHERE s.id = v_stage;

  UPDATE public.deals SET stage_id = p_target_stage_id
    WHERE id = p_deal_id AND account_id = v_account;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sem permissão para mover este negócio.' USING ERRCODE = '42501';
  END IF;

  IF v_note IS NOT NULL THEN
    v_record := '[Etapa: ' || coalesce(v_from, 'Anterior') || ' → ' || v_to || ']' || E'\n' || v_note;
    IF v_contact IS NOT NULL THEN
      -- Existing shared history and latest-note trigger; author/time retained.
      INSERT INTO public.contact_notes(account_id, contact_id, user_id, note_text)
        VALUES(v_account, v_contact, auth.uid(), v_record);
    ELSE
      -- Standalone opportunities have no contact history yet. Preserve the
      -- existing deal notes, adding an attributed entry on that opportunity.
      SELECT p.full_name INTO v_author FROM public.profiles p
        WHERE p.user_id = auth.uid() AND p.account_id = v_account;
      UPDATE public.deals SET
        notes = concat_ws(E'\n\n', nullif(notes,''),
          '[' || to_char(current_timestamp AT TIME ZONE 'America/Fortaleza','DD/MM/YYYY HH24:MI') || ' · ' || coalesce(nullif(v_author,''),auth.uid()::text) || '] ' || v_record),
        latest_note_text = v_record, latest_note_at = current_timestamp
        WHERE id = p_deal_id AND account_id = v_account;
    END IF;
  END IF;

  SELECT jsonb_build_object('id',d.id,'stage_id',d.stage_id,
    'latest_note_text',d.latest_note_text,'latest_note_at',d.latest_note_at)
    INTO v_result FROM public.deals d WHERE d.id = p_deal_id AND d.account_id = v_account;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.move_deal_manually(uuid,uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_deal_manually(uuid,uuid,uuid,text) TO authenticated;
COMMENT ON FUNCTION public.move_deal_manually(uuid,uuid,uuid,text) IS
  'Manual UI transfer after confirmation, with optional attributed note in the same transaction. Automatic agents retain their existing write paths.';
NOTIFY pgrst, 'reload schema';
COMMIT;
