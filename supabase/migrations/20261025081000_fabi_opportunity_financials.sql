BEGIN;
-- Keep deals.value masked and deal_financials RLS unchanged.
-- Updating AI memory and the admin-visible opportunity value is one transaction.
CREATE FUNCTION public.sync_fabi_opportunity_financials() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE o public.event_sales_operations%ROWTYPE; quantity numeric; unit_price numeric; total numeric:=0;
BEGIN
  IF NEW.account_id<>'871ea986-9d9b-4d7b-a0f8-da44687a1de3'::uuid
    OR NEW.status<>'open' OR NOT public.is_service_role_request() THEN RETURN NEW; END IF;
  SELECT * INTO o FROM public.event_sales_operations WHERE account_id=NEW.account_id
    AND pipeline_id=NEW.pipeline_id LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.event_sales_context->>'quantityConfirmed'='true'
    AND jsonb_typeof(NEW.event_sales_context->'quantity')='number' THEN
    quantity:=(NEW.event_sales_context->>'quantity')::numeric;
    unit_price:=CASE NEW.event_sales_context->>'paymentMethod' WHEN 'pix' THEN o.pix_price WHEN 'card' THEN o.card_price ELSE NULL END;
    IF quantity BETWEEN 1 AND 100 AND quantity=trunc(quantity) AND unit_price>=0
      THEN total:=round(unit_price,2)*quantity; END IF;
  END IF;
  INSERT INTO public.deal_financials(deal_id,account_id,value,currency)
    VALUES(NEW.id,NEW.account_id,total,'BRL')
    ON CONFLICT(deal_id) DO UPDATE SET value=excluded.value,currency=excluded.currency,updated_at=now()
      WHERE public.deal_financials.account_id=excluded.account_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sync_fabi_opportunity_financials() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER sync_fabi_opportunity_financials AFTER INSERT OR UPDATE OF event_sales_context ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.sync_fabi_opportunity_financials();
NOTIFY pgrst,'reload schema';
COMMIT;
