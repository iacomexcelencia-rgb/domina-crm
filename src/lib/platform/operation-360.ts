export const OPERATION_360_PATH = '/admin/operacao-360';
export const OPERATION_TIME_ZONE = 'America/Fortaleza';
export const CONVERSATION_LOOKBACK_DAYS = 7;
export const CONVERSATION_WAIT_MINUTES = 30;
export const DEAL_IDLE_DAYS = 7;

const DAY_MS = 86_400_000;

export const operationSignalLabels = {
  whatsapp: 'WhatsApp',
  scheduled_failure: 'Envio agendado',
  waiting_reply: 'Resposta humana',
  overdue_deal: 'Fechamento vencido',
  stalled_deal: 'Oportunidade parada',
} as const;

export type OperationSignal = keyof typeof operationSignalLabels;

export type OperationTarget =
  | { kind: 'contact'; id: string }
  | { kind: 'conversation'; id: string }
  | { kind: 'deal'; id: string; pipelineId: string }
  | { kind: 'whatsapp' }
  | { kind: 'scheduled' };

export interface OperationItem {
  id: string;
  kind: OperationSignal;
  title: string;
  reason: string;
  since: string;
  target: OperationTarget;
}

export interface OperationCompany {
  id: string;
  name: string;
  operation: string | null;
  summary: {
    newContacts: number;
    activeConversations: number;
    newDeals: number;
    failedSends: number;
  } | null;
  limited: boolean;
  items: OperationItem[];
}

export interface OperationSnapshot {
  asOf: string;
  companies: OperationCompany[];
}

export const operationMetrics = {
  newContacts: {
    label: 'Novos contatos',
    description: 'Contatos cadastrados no período.',
    timeLabel: 'Cadastro',
  },
  activeConversations: {
    label: 'Conversas com atividade',
    description:
      'Cada conversa conta uma vez, pelo horário da última mensagem.',
    timeLabel: 'Última mensagem',
  },
  newDeals: {
    label: 'Novas oportunidades',
    description:
      'Oportunidades criadas no período, independentemente da etapa atual.',
    timeLabel: 'Criação',
  },
  failedSends: {
    label: 'Falhas em envios agendados',
    description:
      'Cada destinatário cujo envio agendado terminou com falha conta uma vez.',
    timeLabel: 'Horário da falha',
  },
} as const satisfies Record<
  keyof NonNullable<OperationCompany['summary']>,
  {
    label: string;
    description: string;
    timeLabel: string;
  }
>;

export type OperationMetric = keyof typeof operationMetrics;
export const operationMetricKeys = Object.keys(
  operationMetrics
) as OperationMetric[];

export interface OperationMetricDetails {
  total: number;
  pageSize: number;
  startOfDay: string;
  records: {
    id: string;
    companyId: string;
    companyName: string;
    title: string;
    at: string;
    fields: { label: string; value: string; date?: boolean }[];
    target: OperationTarget;
  }[];
}

export function operationWindow(now: Date) {
  const date = new Intl.DateTimeFormat('sv-SE', {
    timeZone: OPERATION_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return {
    date,
    startOfDay: new Date(`${date}T00:00:00-03:00`).toISOString(),
    asOf: now.toISOString(),
    recentConversation: new Date(
      now.getTime() - CONVERSATION_LOOKBACK_DAYS * DAY_MS
    ).toISOString(),
    waitingBefore: new Date(
      now.getTime() - CONVERSATION_WAIT_MINUTES * 60_000
    ).toISOString(),
    idleBefore: new Date(now.getTime() - DEAL_IDLE_DAYS * DAY_MS).toISOString(),
  };
}

export function waitingForHuman(
  inbound: string,
  human: string | undefined,
  before: string
) {
  const receivedAt = Date.parse(inbound);
  return (
    receivedAt <= Date.parse(before) &&
    (!human || receivedAt > Date.parse(human))
  );
}

const priority: Record<OperationSignal, number> = {
  whatsapp: 0,
  scheduled_failure: 1,
  waiting_reply: 2,
  overdue_deal: 3,
  stalled_deal: 4,
};

export function prioritizedOperationQueue(companies: OperationCompany[]) {
  return companies
    .flatMap((company) =>
      company.items.map((item) => ({
        ...item,
        companyId: company.id,
        companyName: company.name,
      }))
    )
    .sort(
      (a, b) =>
        priority[a.kind] - priority[b.kind] ||
        Date.parse(a.since) - Date.parse(b.since) ||
        a.id.localeCompare(b.id)
    );
}

export function operationTargetPath(target: OperationTarget) {
  switch (target.kind) {
    case 'contact':
      return `/contacts?${new URLSearchParams({ contact: target.id })}`;
    case 'conversation':
      return `/inbox?${new URLSearchParams({ c: target.id })}`;
    case 'deal':
      return `/pipelines?${new URLSearchParams({ pipeline: target.pipelineId, deal: target.id })}`;
    case 'whatsapp':
      return '/settings?tab=whatsapp';
    case 'scheduled':
      return '/broadcasts';
  }
}
