'use client';

import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useAuth } from '@/hooks/use-auth';
import {
  indexQueueDeals,
  type QueueAgentConfig,
  type QueueDeal,
  type QueueStage,
} from '@/lib/inbox/conversation-badges';
import { createClient } from '@/lib/supabase/client';
import { fetchPagedRows } from '@/lib/supabase/fetch-paged';

const REFRESH_MS = 30_000;

type QueueMetadata = {
  accountId: string;
  deals: ReturnType<typeof indexQueueDeals> | null;
  stages: Map<string, QueueStage> | null;
  agents: QueueAgentConfig;
  now: number;
};

const noAgents: QueueAgentConfig = { general: false, eventChannels: new Map() };
const legacyStages: Record<string, string> = {
  'New Lead': 'Novo lead',
  Qualified: 'Qualificado',
  'Proposal Sent': 'Proposta enviada',
  Negotiation: 'Negociação',
  Won: 'Ganho',
  Lost: 'Desqualificados',
};

async function readStages(db: SupabaseClient, accountId: string) {
  const { data, error } = await db
    .from('pipeline_stages')
    .select(
      'id,name,color,pipeline:pipelines!pipeline_stages_pipeline_id_fkey!inner(name)'
    )
    .eq('pipeline.account_id', accountId)
    .order('id')
    .overrideTypes<
      Array<Omit<QueueStage, 'pipeline'> & { pipeline: { name: string } }>,
      { merge: false }
    >();
  if (error) throw error;
  return new Map(
    (data ?? []).map((stage) => [
      stage.id,
      {
        ...stage,
        name: legacyStages[stage.name] ?? stage.name,
        pipeline:
          stage.pipeline.name === 'Sales Pipeline'
            ? 'Funil de vendas'
            : stage.pipeline.name,
      },
    ])
  );
}

async function readAgents(
  db: SupabaseClient,
  accountId: string,
  hasAgentsFeature: boolean
): Promise<QueueAgentConfig> {
  if (!hasAgentsFeature) return noAgents;
  const [general, operations] = await Promise.all([
    db
      .from('ai_configs')
      .select('is_active,auto_reply_enabled')
      .eq('account_id', accountId)
      .maybeSingle(),
    db
      .from('event_sales_operations')
      .select('whatsapp_config_id,ai_enabled')
      .eq('account_id', accountId)
      .eq('status', 'running'),
  ]);
  return {
    general: Boolean(
      general.data?.is_active && general.data.auto_reply_enabled
    ),
    eventChannels: new Map(
      (operations.data ?? [])
        .filter((item) => item.whatsapp_config_id)
        .map((item) => [
          item.whatsapp_config_id,
          general.data?.is_active === true && item.ai_enabled === true,
        ])
    ),
  };
}

export function useConversationBadges() {
  const { accountId, hasAdvancedFeature } = useAuth();
  const agentsFeature = hasAdvancedFeature('agents');
  const [metadata, setMetadata] = useState<QueueMetadata | null>(null);

  useEffect(() => {
    if (!accountId) return;
    const db = createClient();
    const account = accountId;
    let disposed = false;
    let running = false;
    let revision: string | null = null;

    async function refreshDeals() {
      const latest = await db
        .from('deals')
        .select('id,updated_at', { count: 'exact' })
        .eq('account_id', account)
        .order('updated_at', { ascending: false, nullsFirst: false })
        .order('id')
        .limit(1)
        .maybeSingle();
      if (latest.error) throw latest.error;
      const next = JSON.stringify([
        latest.count,
        latest.data?.id,
        latest.data?.updated_at,
      ]);
      if (revision === next) return null;

      const deals = await fetchPagedRows(
        (from, to) =>
          db
            .from('deals')
            .select(
              'id,contact_id,conversation_id,whatsapp_config_id,stage_id,status'
            )
            .eq('account_id', account)
            .order('created_at', { ascending: false })
            .order('id')
            .range(from, to)
            .overrideTypes<QueueDeal[], { merge: false }>(),
        { maxRows: Number.POSITIVE_INFINITY }
      );
      revision = next;
      return indexQueueDeals(deals);
    }

    async function refresh() {
      if (disposed || running || document.visibilityState !== 'visible') return;
      running = true;
      try {
        const [deals, stages, agents] = await Promise.allSettled([
          refreshDeals(),
          readStages(db, account),
          readAgents(db, account, agentsFeature),
        ]);
        if (disposed) return;
        const now = Date.now();
        setMetadata((previous) => ({
          accountId: account,
          deals:
            (deals.status === 'fulfilled' ? deals.value : null) ??
            (previous?.accountId === account ? previous.deals : null),
          stages:
            (stages.status === 'fulfilled' ? stages.value : null) ??
            (previous?.accountId === account ? previous.stages : null),
          agents: agents.status === 'fulfilled' ? agents.value : noAgents,
          now,
        }));
      } finally {
        running = false;
      }
    }

    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    const sync = () => void refresh();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('focus', sync);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('focus', sync);
    };
  }, [accountId, agentsFeature]);

  return metadata?.accountId === accountId ? metadata : null;
}
