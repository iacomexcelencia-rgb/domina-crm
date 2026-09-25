import { createClient } from '@supabase/supabase-js';

const url = process.env.STAGING_SUPABASE_URL;
const serviceRoleKey = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY;
const email = process.argv[2]?.trim().toLowerCase();

if (!url || !serviceRoleKey || !email) {
  throw new Error(
    'Usage: STAGING_SUPABASE_URL=... STAGING_SUPABASE_SERVICE_ROLE_KEY=... node scripts/inspect-ai-staging-account.mjs <email>'
  );
}

if (!url.includes('ovrgampkdffguhkwqgym.supabase.co')) {
  throw new Error('Refusing to inspect an account outside DOMINA staging');
}

const admin = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

let targetUser = null;
for (let page = 1; page <= 20 && !targetUser; page += 1) {
  const { data, error } = await admin.auth.admin.listUsers({
    page,
    perPage: 100,
  });
  if (error) throw error;
  targetUser = data.users.find((user) => user.email?.toLowerCase() === email);
  if (data.users.length < 100) break;
}

if (!targetUser) throw new Error(`No staging user found for ${email}`);

const { data: profile, error: profileError } = await admin
  .from('profiles')
  .select('account_id')
  .eq('user_id', targetUser.id)
  .single();
if (profileError || !profile?.account_id) {
  throw profileError ?? new Error('Staging profile has no account');
}

const accountId = profile.account_id;
const [
  rollouts,
  policy,
  jobs,
  usage,
  whatsapp,
  transcriptions,
  summaries,
  questions,
  analyticsGoals,
  dealAttributions,
] = await Promise.all([
  admin
    .from('account_feature_rollouts')
    .select('feature_key,is_enabled')
    .eq('account_id', accountId)
    .in('feature_key', [
      'sales_actions',
      'crm_ai',
      'advanced_analytics',
      'google_integrations',
    ]),
  admin
    .from('ai_account_policies')
    .select(
      'managed_ai_enabled,monthly_included_credits,spend_alert_percent,allow_fill_empty_fields,allow_create_tasks,allow_update_score,allow_assign_responsible'
    )
    .eq('account_id', accountId)
    .maybeSingle(),
  admin
    .from('background_jobs')
    .select('job_type,status')
    .eq('account_id', accountId),
  admin
    .from('ai_usage_ledger')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
  admin
    .from('whatsapp_config')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
  admin
    .from('ai_audio_transcriptions')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
  admin
    .from('ai_manager_daily_summaries')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
  admin
    .from('ai_crm_questions')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
  admin
    .from('analytics_goals')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
  admin
    .from('deal_attributions')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId),
]);

for (const result of [
  rollouts,
  policy,
  jobs,
  usage,
  whatsapp,
  transcriptions,
  summaries,
  questions,
  analyticsGoals,
  dealAttributions,
]) {
  if (result.error) throw result.error;
}

const jobsByStatus = (jobs.data ?? []).reduce((summary, job) => {
  const key = `${job.status}:${job.job_type}`;
  summary[key] = (summary[key] ?? 0) + 1;
  return summary;
}, {});

console.log(
  JSON.stringify({
    ok: true,
    email,
    features: Object.fromEntries(
      (rollouts.data ?? []).map((rollout) => [
        rollout.feature_key,
        rollout.is_enabled === true,
      ])
    ),
    policy: policy.data,
    jobsByStatus,
    aiUsageEntries: usage.count ?? 0,
    whatsappConnections: whatsapp.count ?? 0,
    artifacts: {
      transcriptions: transcriptions.count ?? 0,
      managerSummaries: summaries.count ?? 0,
      crmQuestions: questions.count ?? 0,
      analyticsGoals: analyticsGoals.count ?? 0,
      dealAttributions: dealAttributions.count ?? 0,
    },
  })
);
