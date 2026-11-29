// Isolated PostgreSQL/WASM test. No environment, network, production client or sends.
import { PGlite } from '../../artifacts/fabi-pg-test/node_modules/@electric-sql/pglite/dist/index.js';
import { readFile } from 'node:fs/promises';
const db=new PGlite();
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE accounts(id uuid primary key, mirror_send_enabled boolean default true);
    CREATE TABLE contacts(id uuid primary key default gen_random_uuid(),account_id uuid,user_id uuid,name text,phone text);
    CREATE TABLE whatsapp_config(id uuid primary key default gen_random_uuid(),account_id uuid,user_id uuid,provider_status text,provider_desired_state text);
    CREATE TABLE conversations(id uuid primary key default gen_random_uuid(),account_id uuid,user_id uuid,contact_id uuid,whatsapp_config_id uuid,assigned_agent_id uuid,ai_autoreply_disabled boolean default false,last_message_text text,last_message_at timestamptz,updated_at timestamptz default now());
    CREATE TABLE flow_runs(id uuid primary key default gen_random_uuid(),account_id uuid,contact_id uuid,status text,ended_at timestamptz,end_reason text);
    CREATE TABLE messages(id uuid primary key default gen_random_uuid(),message_id text,conversation_id uuid,sender_type text,content_type text,content_text text,status text,provider text,provider_direction text,created_at timestamptz default now());
    CREATE TABLE event_sales_operations(id uuid primary key default gen_random_uuid(),account_id uuid,whatsapp_config_id uuid,pipeline_id uuid,status text,ai_enabled boolean,stage_ids jsonb,timezone text,send_after time,send_before time);
    CREATE TABLE deals(id uuid primary key default gen_random_uuid(),account_id uuid,user_id uuid,pipeline_id uuid,stage_id uuid,contact_id uuid,conversation_id uuid,title text,value numeric,currency text,status text,created_at timestamptz default now());
    CREATE TABLE event_sales_inbound_jobs(id uuid primary key default gen_random_uuid(),account_id uuid,operation_id uuid,conversation_id uuid,message_id uuid unique,status text default 'queued',attempts integer default 0,available_at timestamptz default now(),last_error text,prepared_reply jsonb,locked_at timestamptz,locked_by text,completed_at timestamptz);
    CREATE TABLE mirror_outbound_jobs(id uuid primary key default gen_random_uuid(),account_id uuid,whatsapp_config_id uuid,conversation_id uuid,contact_id uuid,message_id uuid,recipient_phone text,content_text text,content_type text,status text,last_error text,completed_at timestamptz,claimed_at timestamptz,attempts integer default 0,provider_message_id text,event_sales_operation_id uuid,event_sales_followup_id uuid,event_sales_source_inbound_at timestamptz,event_sales_expires_at timestamptz,created_at timestamptz default now());
    CREATE TABLE event_sales_opt_outs(account_id uuid,contact_id uuid,reason text,primary key(account_id,contact_id));
    CREATE TABLE event_sales_followups(id uuid primary key default gen_random_uuid(),operation_id uuid,account_id uuid,deal_id uuid,conversation_id uuid,contact_id uuid,step integer,due_at timestamptz,source_inbound_at timestamptz,status text default 'pending',claimed_at timestamptz,sent_at timestamptz,error_message text,unique(operation_id,conversation_id,source_inbound_at,step));
    CREATE FUNCTION is_service_role_request() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role'='service_role' $$;
    INSERT INTO accounts VALUES('871ea986-9d9b-4d7b-a0f8-da44687a1de3',true),('3521eb49-6d9e-486c-9340-c401e0fe54bf',true);
    INSERT INTO whatsapp_config(account_id,user_id,provider_status,provider_desired_state) SELECT id,gen_random_uuid(),'disconnected','disconnected' FROM accounts;
    INSERT INTO event_sales_operations(account_id,whatsapp_config_id,pipeline_id,status,ai_enabled,stage_ids,timezone,send_after,send_before)
      SELECT account_id,id,gen_random_uuid(),'running',true,jsonb_build_object('new_lead',gen_random_uuid(),'conversation',gen_random_uuid(),'interested',gen_random_uuid(),'link_sent',gen_random_uuid(),'payment_pending',gen_random_uuid()),'America/Fortaleza','09:00','20:00' FROM whatsapp_config WHERE account_id='871ea986-9d9b-4d7b-a0f8-da44687a1de3';
  `);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261025050000_fabi_human_pause_followup_retry.sql',import.meta.url),'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/20261025060000_fabi_followup_conversation_preview.sql',import.meta.url),'utf8'));
  if (process.argv.includes('--reminders')) {
    await db.exec(`ALTER TABLE deals ADD COLUMN event_sales_context jsonb NOT NULL DEFAULT '{}', ADD COLUMN event_sales_summary text;
      ALTER TABLE mirror_outbound_jobs ADD COLUMN event_sales_deal_id uuid, ADD COLUMN event_sales_target_stage_id uuid,
      ADD COLUMN event_sales_expected_stage_id uuid, ADD COLUMN event_sales_schedule_followups boolean DEFAULT false,
      ADD COLUMN event_sales_finalized_at timestamptz;`);
    await db.exec(`ALTER TABLE event_sales_operations ADD COLUMN pix_price numeric DEFAULT 357,ADD COLUMN card_price numeric DEFAULT 397;
      CREATE TABLE deal_financials(deal_id uuid primary key,account_id uuid,value numeric,currency text,updated_at timestamptz default now());`);
    const memoryMigration=await readFile(new URL('../../supabase/migrations/20261020190000_event_sales_conversation_memory.sql',import.meta.url),'utf8');
    await db.exec(memoryMigration.slice(memoryMigration.indexOf('CREATE OR REPLACE FUNCTION public.finalize_event_sales_reply'),memoryMigration.indexOf('CREATE OR REPLACE FUNCTION public.claim_due_event_sales_followup')));
    await db.exec(await readFile(new URL('../../supabase/migrations/20261025080000_fabi_purchase_reminders.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../../supabase/migrations/20261025081000_fabi_opportunity_financials.sql',import.meta.url),'utf8'));
    if (process.argv.includes('--contextual')) await db.exec(await readFile(new URL('../../supabase/migrations/20261027212652_fabi_contextual_reminders.sql',import.meta.url),'utf8'));
  }
  const result=await db.exec('BEGIN;\n'+await readFile(new URL('./verify-fabi-pause.sql',import.meta.url),'utf8'));
  console.log(JSON.stringify(result.at(-1)?.rows));
  if (process.argv.includes('--reminders')) {
    const reminders=await db.exec(await readFile(new URL('./verify-fabi-reminders.sql',import.meta.url),'utf8'));
    console.log(JSON.stringify(reminders.at(-1)?.rows));
    const financials=await db.exec(await readFile(new URL('./verify-fabi-financials.sql',import.meta.url),'utf8'));
    console.log(JSON.stringify(financials.at(-1)?.rows));
    if (process.argv.includes('--contextual')) {
      const contextual=await db.exec(await readFile(new URL('./verify-fabi-contextual-reminders.sql',import.meta.url),'utf8'));
      console.log(JSON.stringify(contextual.at(-1)?.rows));
    }
  }
} catch (error) { console.error('SQL verification failed:', error.message); process.exitCode=1; }
finally { await db.close(); }
