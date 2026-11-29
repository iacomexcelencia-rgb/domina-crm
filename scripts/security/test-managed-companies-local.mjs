// In-memory PostgreSQL. Fixtures contain no credentials or customer records.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '../../artifacts/fabi-pg-test/node_modules/@electric-sql/pglite/dist/index.js';
const db = new PGlite();
const owner = 'b5550390-24f2-469b-8744-06115fba6f0f';
const home = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
const member = '00000000-0000-4000-8000-000000000010';
const session1 = '00000000-0000-4000-8000-000000000020';
const session2 = '00000000-0000-4000-8000-000000000021';
const session3 = '00000000-0000-4000-8000-000000000022';
const read = file => readFile(new URL(file,import.meta.url),'utf8');
const migration = name => read('../../supabase/migrations/'+name+'.sql');
const scalar = async (sql,params=[]) => Object.values((await db.query(sql,params)).rows[0])[0];
async function signIn(user,session,expected='home') {
  await db.exec('RESET ROLE; SET ROLE authenticated');
  await db.query("select set_config('request.jwt.claims',$1,false),set_config('request.headers',$2,false)",[
    JSON.stringify({sub:user,session_id:session}),JSON.stringify({'x-domina-company':expected})]);
}
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid REFERENCES auth.users);
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claims',true)::jsonb$$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT (auth.jwt()->>'sub')::uuid$$;
    CREATE TYPE account_role_enum AS ENUM ('owner','admin','agent','viewer');
    CREATE TABLE accounts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text, owner_user_id uuid REFERENCES auth.users,
      plan_code text,default_currency text,billing_status text,billing_period text,trial_started_at timestamptz,trial_ends_at timestamptz,
      manual_billing_note text,max_members int DEFAULT 3,max_whatsapp_connections int DEFAULT 10,
      lead_intake_enabled boolean,radar_credits_enabled boolean,mirror_send_enabled boolean,mirror_send_beta_enabled boolean);
    CREATE UNIQUE INDEX idx_accounts_one_per_owner ON accounts(owner_user_id);
    CREATE TABLE profiles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid UNIQUE REFERENCES auth.users,
      account_id uuid REFERENCES accounts,account_role account_role_enum,email text,full_name text,avatar_url text);
    CREATE TABLE radar_prospects(user_id uuid REFERENCES profiles(user_id) ON DELETE SET NULL);
    CREATE TABLE contacts(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_id uuid REFERENCES accounts);
    CREATE TABLE platform_admins(user_id uuid,is_active boolean); ALTER TABLE platform_admins ENABLE ROW LEVEL SECURITY;
    CREATE TABLE pipelines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),account_id uuid,user_id uuid,name text);
    CREATE TABLE pipeline_stages(pipeline_id uuid,name text,position int);
    CREATE TABLE commercial_catalog_items(account_id uuid,created_by uuid,item_type text,name text,description text,is_active boolean);
    CREATE TABLE whatsapp_config(account_id uuid,user_id uuid,display_name text,is_primary boolean,default_pipeline_id uuid,
      provider text,provider_mode text,provider_status text,provider_desired_state text,provider_capabilities jsonb,provider_webhook_token text,status text);
    CREATE TABLE account_product_entitlements(account_id uuid,product_code text,is_active boolean,limits jsonb,updated_by uuid,primary key(account_id,product_code));
    CREATE TABLE account_feature_rollouts(account_id uuid,feature_key text,is_enabled boolean,updated_by uuid,primary key(account_id,feature_key));
    CREATE FUNCTION account_has_feature(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM account_feature_rollouts WHERE account_id=$1 AND feature_key=$2 AND is_enabled) $$;
    CREATE TABLE managed_service_contracts(account_id uuid PRIMARY KEY,monthly_fee_cents int,product_name text,agent_instructions text);
    GRANT SELECT,UPDATE,INSERT ON profiles,contacts,accounts TO authenticated;
    ALTER TABLE profiles ENABLE ROW LEVEL SECURITY; ALTER TABLE contacts ENABLE ROW LEVEL SECURITY; ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
    CREATE POLICY profiles_select ON profiles FOR SELECT TO authenticated USING(true);
    CREATE POLICY contacts_select ON contacts FOR SELECT TO authenticated USING(true);
    CREATE POLICY contacts_insert ON contacts FOR INSERT TO authenticated WITH CHECK(true);
    CREATE POLICY read_accounts ON accounts FOR SELECT TO authenticated USING(true);
  `);
  await db.query('insert into auth.users values ($1,$2),($3,$4)',[owner,'omaestrodaia@gmail.com',member,'teste@example.invalid']);
  await db.query('insert into auth.sessions values ($1,$2),($3,$2),($4,$5)',[session1,owner,session2,session3,member]);
  await db.query("insert into accounts(id,name,owner_user_id) values($1,'Principal',$2)",[home,owner]);
  await db.query("insert into profiles(user_id,email,account_id,account_role) values($1,'omaestrodaia@gmail.com',$2,'owner')",[owner,home]);
  await db.exec(await migration('20261118210916_managed_company_sessions'));
  await db.exec(`
    CREATE TABLE conversations(id uuid primary key,account_id uuid);
    CREATE TABLE deals(account_id uuid);
    CREATE TABLE deal_financials(account_id uuid);
    CREATE TABLE tags(account_id uuid);
    CREATE TABLE contact_tags(contact_id uuid);
    CREATE TABLE messages(conversation_id uuid);
  `);
  for (const table of ['deals','deal_financials','tags','pipelines','whatsapp_config','conversations','contact_tags','messages','pipeline_stages']) {
    await db.exec(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY ${table}_select ON ${table} FOR SELECT USING (false);`);
  }
  for (const table of ['contact_tags','messages','pipeline_stages']) {
    await db.exec(`CREATE POLICY ${table}_modify ON ${table} FOR ALL USING(false);`);
  }
  await db.exec(await migration('20261118215138_cache_company_membership_for_crm_reads'));
  const setup = await read('../provision-moving.sql');
  await db.exec(setup); await db.exec(setup);
  const moving = await scalar("select id from accounts where name='Moving'");
  assert.equal(await scalar("select count(*)::int from whatsapp_config where account_id=$1 and provider='baileys' and provider_desired_state='disconnected'",[moving]),1);
  assert.equal(await scalar('select feature_key from account_feature_rollouts where account_id=$1 and is_enabled',[moving]),'agents');
  assert.equal(await scalar('select count(*)::int from account_feature_rollouts where account_id=$1 and is_enabled',[moving]),1);
  await db.query("insert into profiles(user_id,account_id,account_role) values ($1,$2,'admin')",[member,moving]);
  await db.query('insert into contacts(account_id) values ($1),($2)',[home,moving]);
  await signIn(owner,session1);
  assert.equal(await scalar('select count(*)::int from owner_company_choices()'),2);
  assert.equal(await scalar('select account_id from contacts'),home);
  await db.query('select switch_owner_company($1,$2)',[moving,home]);
  assert.equal(await scalar('select count(*)::int from contacts'),0);
  await signIn(owner,session1,moving);
  assert.equal(await scalar("select session_company_for_role('owner')"),moving);
  assert.equal(await scalar('select account_id from contacts'),moving);
  assert.equal(await scalar('select account_id from profiles where user_id=$1',[owner]),moving);
  assert.equal(await scalar('select count(*)::int from accounts'),1);
  await assert.rejects(db.query('insert into contacts(account_id) values ($1)',[home]),/row-level security/);
  await signIn(owner,session2);
  assert.equal(await scalar('select account_id from contacts'),home);
  await signIn(member,session3);
  assert.equal(await scalar("select session_company_for_role('owner')"),null);
  assert.equal(await scalar("select session_company_for_role('admin')"),moving);
  assert.equal(await scalar('select count(*)::int from owner_company_choices()'),0);
  assert.equal(await scalar('select account_id from contacts'),moving);
  await assert.rejects(db.query('select switch_owner_company($1,$2)',[home,moving]),/privilege|permission/i);
  await assert.rejects(db.query("update profiles set account_role='owner' where user_id=$1",[member]),/permission/i);
  await signIn(owner,session1,moving);
  await db.query('select switch_owner_company($1,$2)',[home,moving]);
  await signIn(owner,session1);
  assert.equal(await scalar('select account_id from contacts'),home);
  console.log('PASS: provisioning retry, features, owner, member, session isolation, stale tab and return to home');
} finally { await db.close(); }
