import type { SupabaseClient } from '@supabase/supabase-js';
import { FABRICA_ACCOUNT_ID } from '@/lib/contacts/origin-tags';
import {
  CONVERSATION_WAIT_MINUTES,
  DEAL_IDLE_DAYS,
  operationWindow,
  waitingForHuman,
  type OperationCompany,
  type OperationItem,
  type OperationMetric,
  type OperationMetricDetails,
  type OperationSnapshot,
} from './operation-360';

const MAX_PER_SIGNAL = 12;
const CONVERSATION_SCAN = 160;
const COMPANY_CONCURRENCY = 4;
const DEAL_FIELDS = 'id,pipeline_id,title,updated_at,expected_close_date';
const METRIC_PAGE_SIZE = 25;

const metricSources = {
  newContacts: { table: 'contacts', time: 'created_at' },
  activeConversations: { table: 'conversations', time: 'last_message_at' },
  newDeals: { table: 'deals', time: 'created_at' },
  failedSends: { table: 'scheduled_mirror_recipients', time: 'completed_at' },
} as const;

function metricQuery<Select extends string>(
  db: SupabaseClient,
  metric: OperationMetric,
  columns: Select,
  companyIds: string[],
  window: ReturnType<typeof operationWindow>,
  head = false
) {
  const { table, time } = metricSources[metric];
  const query = db
    .from(table)
    .select(columns, { count: 'exact', head })
    .in('account_id', companyIds)
    .gte(time, window.startOfDay)
    .lte(time, window.asOf);
  return metric === 'failedSends' ? query.eq('status', 'failed') : query;
}

const metricColumns = {
  newContacts: 'id,account_id,created_at,name,phone,email,company',
  activeConversations:
    'id,account_id,last_message_at,status,contact:contacts(account_id,name,phone),channel:whatsapp_config!conversations_whatsapp_config_id_fkey(account_id,display_name)',
  newDeals:
    'id,account_id,created_at,title,pipeline_id,status,contact:contacts!deals_contact_id_fkey(account_id,name),pipeline:pipelines!deals_pipeline_id_fkey(account_id,name),stage:pipeline_stages!deals_stage_id_fkey(pipeline_id,name)',
  failedSends:
    'id,account_id,completed_at,name_snapshot,phone_snapshot,reason,batch:scheduled_mirror_batches(account_id,scheduled_at)',
} as const;

type MetricSource = {
  id: string;
  account_id: string;
  created_at?: string;
  last_message_at?: string;
  completed_at?: string;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  status?: string | null;
  title?: string | null;
  pipeline_id?: string;
  contact?: {
    account_id: string;
    name: string | null;
    phone?: string | null;
  } | null;
  channel?: { account_id: string; display_name: string | null } | null;
  pipeline?: { account_id: string; name: string } | null;
  stage?: { pipeline_id: string; name: string } | null;
  name_snapshot?: string | null;
  phone_snapshot?: string | null;
  reason?: string | null;
  batch?: { account_id: string; scheduled_at: string } | null;
};

const statuses: Record<string, string> = {
  open: 'Em aberto',
  pending: 'Pendente',
  closed: 'Fechada',
  won: 'Ganha',
  lost: 'Perdida',
};

function metricRecord(
  metric: OperationMetric,
  row: MetricSource,
  companyName: string
): OperationMetricDetails['records'][number] {
  const fields: OperationMetricDetails['records'][number]['fields'] = [];
  function add(label: string, value: string | null | undefined, date = false) {
    if (value?.trim()) fields.push({ label, value, date });
  }
  const base = {
    id: row.id,
    companyId: row.account_id,
    companyName,
    at: row[metricSources[metric].time]!,
    fields,
  };
  const contact =
    row.contact?.account_id === row.account_id ? row.contact : null;
  switch (metric) {
    case 'newContacts':
      add('Telefone', row.phone);
      add('E-mail', row.email);
      add('Organização do contato', row.company);
      return {
        ...base,
        title: row.name?.trim() || 'Contato sem nome',
        target: { kind: 'contact', id: row.id },
      };
    case 'activeConversations':
      add('Telefone', contact?.phone);
      add('Situação', row.status && statuses[row.status]);
      add(
        'Canal',
        row.channel?.account_id === row.account_id
          ? row.channel.display_name
          : null
      );
      return {
        ...base,
        title: contact?.name?.trim() || 'Conversa sem nome',
        target: { kind: 'conversation', id: row.id },
      };
    case 'newDeals':
      add('Contato', contact?.name);
      if (row.pipeline?.account_id === row.account_id) {
        add('Funil', row.pipeline.name);
        add(
          'Etapa',
          row.stage?.pipeline_id === row.pipeline_id ? row.stage?.name : null
        );
      }
      add('Situação', row.status && statuses[row.status]);
      return {
        ...base,
        title: row.title?.trim() || 'Oportunidade sem título',
        target: { kind: 'deal', id: row.id, pipelineId: row.pipeline_id! },
      };
    case 'failedSends':
      add('Telefone', row.phone_snapshot);
      add('Motivo', row.reason?.trim() || 'Motivo não registrado');
      add(
        'Envio previsto para',
        row.batch?.account_id === row.account_id
          ? row.batch.scheduled_at
          : null,
        true
      );
      return {
        ...base,
        title: row.name_snapshot?.trim() || 'Destinatário sem nome',
        target: { kind: 'scheduled' },
      };
  }
}

type Company = Pick<OperationCompany, 'id' | 'name' | 'operation'>;
type DealRow = {
  id: string;
  pipeline_id: string;
  title: string;
  updated_at: string;
  expected_close_date: string | null;
};

function dealItem(deal: DealRow, overdue: boolean): OperationItem {
  return {
    id: `deal:${deal.id}`,
    kind: overdue ? 'overdue_deal' : 'stalled_deal',
    title: deal.title,
    reason: overdue
      ? 'A previsão de fechamento passou e a oportunidade continua aberta.'
      : `Oportunidade aberta sem atualização há pelo menos ${DEAL_IDLE_DAYS} dias.`,
    since:
      overdue && deal.expected_close_date
        ? `${deal.expected_close_date}T00:00:00-03:00`
        : deal.updated_at,
    target: { kind: 'deal', id: deal.id, pipelineId: deal.pipeline_id },
  };
}

async function readCompany(
  db: SupabaseClient,
  company: Company,
  window: ReturnType<typeof operationWindow>
): Promise<OperationCompany> {
  const ops = await Promise.all([
    metricQuery(db, 'newContacts', 'id', [company.id], window, true),
    metricQuery(db, 'activeConversations', 'id', [company.id], window, true),
    metricQuery(db, 'newDeals', 'id', [company.id], window, true),
    metricQuery(db, 'failedSends', 'completed_at', [company.id], window)
      .order('completed_at', { ascending: false })
      .limit(1),
    db
      .from('whatsapp_config')
      .select('id,display_name,status,provider_status,updated_at')
      .eq('account_id', company.id)
      .order('is_primary', { ascending: false }),
    db
      .from('conversations')
      .select(
        'id,contact:contacts(name),inbound:messages!inner(created_at),human:messages(created_at)'
      )
      .eq('account_id', company.id)
      .in('status', ['open', 'pending'])
      .eq('contact.account_id', company.id)
      .gte('last_message_at', window.recentConversation)
      .lte('last_message_at', window.asOf)
      .eq('inbound.sender_type', 'customer')
      .gte('inbound.created_at', window.recentConversation)
      .eq('human.sender_type', 'agent')
      .in('human.status', ['sent', 'read', 'delivered'])
      .or('human_intervention.eq.true,provider_direction.eq.phone_outbound', {
        referencedTable: 'human',
      })
      .order('created_at', { referencedTable: 'inbound', ascending: false })
      .order('id', { referencedTable: 'inbound', ascending: false })
      .order('created_at', { referencedTable: 'human', ascending: false })
      .limit(1, { referencedTable: 'inbound' })
      .limit(1, { referencedTable: 'human' })
      .order('last_message_at', { ascending: true })
      .order('id')
      .limit(CONVERSATION_SCAN + 1),
    db
      .from('deals')
      .select(DEAL_FIELDS)
      .eq('account_id', company.id)
      .eq('status', 'open')
      .lt('expected_close_date', window.date)
      .order('expected_close_date')
      .order('id')
      .limit(MAX_PER_SIGNAL + 1),
    db
      .from('deals')
      .select(DEAL_FIELDS)
      .eq('account_id', company.id)
      .eq('status', 'open')
      .lt('updated_at', window.idleBefore)
      .or(`expected_close_date.is.null,expected_close_date.gte.${window.date}`)
      .order('updated_at')
      .order('id')
      .limit(MAX_PER_SIGNAL + 1),
  ]);

  for (const result of ops) {
    if (result.error) throw result.error;
  }

  const [contacts, active, created, failed, channels, recent, overdue, stale] =
    ops;
  const failedSends = failed.count ?? 0;
  const items: OperationItem[] = [];
  const connections = channels.data ?? [];
  const connected = connections.some(
    (channel) => (channel.provider_status ?? channel.status) === 'connected'
  );
  if (!connected) {
    items.push({
      id: `whatsapp:${company.id}`,
      kind: 'whatsapp',
      title: connections.length
        ? 'Nenhum canal consta como conectado'
        : 'WhatsApp ainda não configurado',
      reason: 'Confira as conexões da empresa para restabelecer o atendimento.',
      since: connections[0]?.updated_at ?? window.asOf,
      target: { kind: 'whatsapp' },
    });
  } else {
    for (const channel of connections.filter(
      (row) => row.provider_status === 'error'
    )) {
      items.push({
        id: `whatsapp:${channel.id}`,
        kind: 'whatsapp',
        title: channel.display_name || 'Canal de WhatsApp',
        reason: 'O canal está com status de erro.',
        since: channel.updated_at ?? window.asOf,
        target: { kind: 'whatsapp' },
      });
    }
  }
  if (failedSends > 0) {
    items.push({
      id: `scheduled:${company.id}`,
      kind: 'scheduled_failure',
      title: `${failedSends} ${failedSends === 1 ? 'envio agendado falhou' : 'envios agendados falharam'} hoje`,
      reason: 'Revise o histórico de envios da empresa.',
      since: failed.data?.[0]?.completed_at ?? window.asOf,
      target: { kind: 'scheduled' },
    });
  }

  const waiting = (recent.data ?? [])
    .slice(0, CONVERSATION_SCAN)
    .flatMap((row): OperationItem[] => {
      const inbound = row.inbound[0]?.created_at;
      if (
        !inbound ||
        !waitingForHuman(
          inbound,
          row.human[0]?.created_at,
          window.waitingBefore
        )
      )
        return [];
      // PostgREST returns the many-to-one contact as an object.
      const contact = row.contact as unknown as { name: string | null } | null;
      return [
        {
          id: `conversation:${row.id}`,
          kind: 'waiting_reply',
          title: contact?.name?.trim() || 'Conversa sem nome',
          reason: `Sem resposta humana há pelo menos ${CONVERSATION_WAIT_MINUTES} minutos após a última mensagem do cliente.`,
          since: inbound,
          target: { kind: 'conversation', id: row.id },
        },
      ];
    })
    .sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  items.push(
    ...waiting.slice(0, MAX_PER_SIGNAL),
    ...(overdue.data ?? [])
      .slice(0, MAX_PER_SIGNAL)
      .map((row) => dealItem(row, true)),
    ...(stale.data ?? [])
      .slice(0, MAX_PER_SIGNAL)
      .map((row) => dealItem(row, false))
  );

  return {
    ...company,
    summary: {
      newContacts: contacts.count ?? 0,
      activeConversations: active.count ?? 0,
      newDeals: created.count ?? 0,
      failedSends,
    },
    limited:
      (recent.data?.length ?? 0) > CONVERSATION_SCAN ||
      [waiting, overdue.data, stale.data].some(
        (rows) => (rows?.length ?? 0) > MAX_PER_SIGNAL
      ),
    items,
  };
}

async function operationRoster(db: SupabaseClient): Promise<Company[]> {
  const contracts = await db
    .from('managed_service_contracts')
    .select('account_id,product_name')
    .order('account_id');
  if (contracts.error) throw contracts.error;

  const operations = new Map(
    (contracts.data ?? []).map((row) => [row.account_id, row.product_name])
  );
  const roster = await db
    .from('accounts')
    .select('id,name')
    .in('id', [...new Set([FABRICA_ACCOUNT_ID, ...operations.keys()])])
    .order('name')
    .order('id');
  if (roster.error) throw roster.error;

  return (roster.data ?? []).map(({ id, name }) => ({
    id,
    name: id === FABRICA_ACCOUNT_ID ? 'Fábrica de Mentores' : name,
    operation: operations.get(id) ?? null,
  }));
}

export async function loadOperationMetricDetails(
  db: SupabaseClient,
  metric: OperationMetric,
  at: Date,
  includedIds: string[],
  page: number
): Promise<OperationMetricDetails | null> {
  const window = operationWindow(at);
  const roster = await operationRoster(db);
  const names = new Map(roster.map(({ id, name }) => [id, name]));
  if (includedIds.some((id) => !names.has(id))) return null;
  if (!includedIds.length)
    return {
      total: 0,
      pageSize: METRIC_PAGE_SIZE,
      startOfDay: window.startOfDay,
      records: [],
    };

  const first = (page - 1) * METRIC_PAGE_SIZE;
  const result = await metricQuery(
    db,
    metric,
    metricColumns[metric],
    includedIds,
    window
  )
    .order(metricSources[metric].time, { ascending: false })
    .order('id')
    .range(first, first + METRIC_PAGE_SIZE - 1)
    .overrideTypes<MetricSource[], { merge: false }>();
  if (result.error) throw result.error;
  return {
    total: result.count ?? 0,
    pageSize: METRIC_PAGE_SIZE,
    startOfDay: window.startOfDay,
    records: (result.data ?? []).map((row) =>
      metricRecord(metric, row, names.get(row.account_id)!)
    ),
  };
}

export async function loadOperation360(
  db: SupabaseClient,
  now = new Date()
): Promise<OperationSnapshot> {
  const window = operationWindow(now);
  const rows = await operationRoster(db);
  const companies: OperationCompany[] = [];
  for (let index = 0; index < rows.length; index += COMPANY_CONCURRENCY) {
    const group = rows.slice(index, index + COMPANY_CONCURRENCY);
    const loaded = await Promise.all(
      group.map(async (company) => {
        try {
          return await readCompany(db, company, window);
        } catch (error) {
          console.warn(
            '[operation-360] Could not load company',
            company.id,
            error
          );
          return { ...company, summary: null, limited: false, items: [] };
        }
      })
    );
    companies.push(...loaded);
  }
  return { asOf: window.asOf, companies };
}
