BEGIN;
SET LOCAL request.jwt.claims='{"role":"service_role"}';
DO $$
DECLARE op public.event_sales_operations%ROWTYPE; d uuid; ct uuid; owner_id uuid;
BEGIN
  SELECT * INTO STRICT op FROM public.event_sales_operations WHERE account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3' LIMIT 1;
  SELECT user_id INTO owner_id FROM public.whatsapp_config WHERE id=op.whatsapp_config_id;
  INSERT INTO public.contacts(account_id,user_id,name,phone) VALUES(op.account_id,owner_id,'ROLLBACK FINANCIAL PROBE','559900000000022') RETURNING id INTO ct;
  INSERT INTO public.deals(account_id,user_id,pipeline_id,stage_id,contact_id,title,value,currency,status,event_sales_context)
    VALUES(op.account_id,owner_id,op.pipeline_id,(op.stage_ids->>'link_sent')::uuid,ct,'ROLLBACK FINANCIAL PROBE',0,'BRL','open',
      '{"quantity":4,"quantityConfirmed":true,"paymentMethod":"pix"}') RETURNING id INTO d;
  IF (SELECT value FROM public.deal_financials WHERE deal_id=d)<>round(op.pix_price,2)*4
    OR (SELECT value FROM public.deals WHERE id=d)<>0 THEN RAISE EXCEPTION 'Financial destination incorrect'; END IF;
  UPDATE public.deals SET event_sales_context='{"quantity":2,"quantityConfirmed":true,"paymentMethod":"card"}' WHERE id=d;
  IF (SELECT value FROM public.deal_financials WHERE deal_id=d)<>round(op.card_price,2)*2 THEN RAISE EXCEPTION 'Quantity/payment correction failed'; END IF;
  UPDATE public.deals SET event_sales_context='{"quantity":2,"quantityConfirmed":false,"paymentMethod":"card"}' WHERE id=d;
  IF (SELECT value FROM public.deal_financials WHERE deal_id=d)<>0 THEN RAISE EXCEPTION 'Unconfirmed quantity valued'; END IF;
  UPDATE public.deals SET status='lost',event_sales_context='{"quantity":4,"quantityConfirmed":true,"paymentMethod":"pix"}' WHERE id=d;
  IF (SELECT value FROM public.deal_financials WHERE deal_id=d)<>0 THEN RAISE EXCEPTION 'Closed deal overwritten'; END IF;
  IF has_function_privilege('authenticated','public.sync_fabi_opportunity_financials()','EXECUTE') THEN RAISE EXCEPTION 'Privilege leak'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: protected opportunity amount, quantity/payment changes, unknown quantity, closed deal guard, privileges; rollback completo' AS verificacao;
