// PostgreSQL/WASM only: no environment, production client, network or real sends.
import { PGlite } from '../../artifacts/fabi-pg-test/node_modules/@electric-sql/pglite/dist/index.js';
import { readFile } from 'node:fs/promises';
const db = new PGlite();
const migration = name => readFile(new URL(`../../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid primary key);
    CREATE TABLE accounts(id uuid primary key);
    CREATE TABLE profiles(user_id uuid,account_id uuid);
    CREATE TABLE contacts(id uuid primary key default gen_random_uuid(),account_id uuid,user_id uuid,name text,phone text,phone_normalized text GENERATED ALWAYS AS (regexp_replace(phone,'[^0-9]','','g')) STORED);
    CREATE TABLE whatsapp_config(id uuid primary key default gen_random_uuid(),account_id uuid,user_id uuid,provider text default 'baileys',provider_status text,provider_desired_state text,provider_worker_heartbeat_at timestamptz,provider_updated_at timestamptz default now());
    CREATE TABLE pipelines(id uuid primary key,account_id uuid);
    CREATE TABLE pipeline_stages(id uuid,pipeline_id uuid);
    CREATE TABLE tags(id uuid,account_id uuid);
    CREATE TABLE contact_tags(contact_id uuid,tag_id uuid);
    CREATE TABLE deals(id uuid primary key,account_id uuid,contact_id uuid,pipeline_id uuid,stage_id uuid);
    CREATE TABLE conversations(id uuid primary key default gen_random_uuid(),account_id uuid,user_id uuid,contact_id uuid,whatsapp_config_id uuid,status text,last_message_text text,last_message_at timestamptz,updated_at timestamptz default now(),unique(account_id,whatsapp_config_id,contact_id));
    CREATE TABLE messages(id uuid primary key default gen_random_uuid(),conversation_id uuid,sender_type text,content_type text,content_text text,status text,provider text,provider_direction text,created_at timestamptz default now());
    CREATE TABLE mirror_outbound_jobs(id uuid primary key default gen_random_uuid(),account_id uuid,whatsapp_config_id uuid,conversation_id uuid,message_id uuid,contact_id uuid,recipient_phone text,content_type text,content_text text,status text,last_error text,completed_at timestamptz,event_sales_operation_id uuid);
    CREATE TABLE event_sales_opt_outs(account_id uuid,contact_id uuid,reason text,primary key(account_id,contact_id));
    CREATE TABLE event_sales_operations(id uuid primary key default gen_random_uuid(),account_id uuid,whatsapp_config_id uuid,status text,ai_enabled boolean);
    CREATE FUNCTION is_service_role_request() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('request.jwt.claims',true),'{}')::jsonb->>'role'='service_role' $$;
    CREATE FUNCTION is_account_member(uuid,text DEFAULT 'viewer') RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    INSERT INTO accounts VALUES('871ea986-9d9b-4d7b-a0f8-da44687a1de3'),('3521eb49-6d9e-486c-9340-c401e0fe54bf');
    INSERT INTO auth.users SELECT gen_random_uuid() FROM accounts;
    INSERT INTO whatsapp_config(account_id,user_id,provider_status,provider_desired_state)
      SELECT id,(SELECT id FROM auth.users LIMIT 1),'disconnected','disconnected' FROM accounts;
    INSERT INTO profiles SELECT user_id,account_id FROM whatsapp_config;
    -- Deliberately NO event_sales_operations row. Scheduling must not require one.
  `);
  await db.exec((await migration('20261024120000_scheduled_mirror_messages')).split('CREATE EXTENSION IF NOT EXISTS pg_cron;')[0]);
  await db.exec(await migration('20261024190000_scheduled_mirror_personalized_preview'));
  await db.exec(await migration('20261025070000_independent_scheduled_messages'));
  await db.exec(await migration('20261027190000_scheduled_mirror_batch_interval'));
  await db.exec(`CREATE SCHEMA domina_private;
    ALTER TABLE accounts ADD COLUMN billing_status text DEFAULT 'active';
    CREATE FUNCTION account_has_feature(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT $2='broadcasts' $$;`);
  await db.exec(await migration('20261118211404_managed_company_scheduling'));
  const main = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
  const moving = '3521eb49-6d9e-486c-9340-c401e0fe54bf';
  await db.query("insert into managed_service_contracts(account_id,monthly_fee_cents,product_name) values ($1,150000,'Moving Black')",[moving]);
  const checks = await readFile(new URL('./verify-independent-schedules.sql',import.meta.url),'utf8');
  const result = await db.exec('BEGIN;\n' + checks);
  console.log(JSON.stringify(result.at(-2)?.rows));
  await db.exec('BEGIN;\n' + checks.replaceAll(main,'<home>').replaceAll(moving,main).replaceAll('<home>',moving));
  console.log('PASS: same scheduling lifecycle on the managed company and an isolated channel');
  const counts = await db.query('SELECT (SELECT count(*) FROM scheduled_mirror_batches)::int AS batches,(SELECT count(*) FROM messages)::int AS messages');
  if (counts.rows[0].batches || counts.rows[0].messages) throw new Error('Rollback did not preserve empty baseline');
  console.log('PASS: transaction rolled back; zero persistent test rows');
} catch (error) { console.error('SQL verification failed:', error.message); process.exitCode=1; }
finally { await db.close(); }
