'use client';

import { useMemo } from 'react';
import type { Deal, PipelineStage } from '@/types';
import {
  DollarSign,
  TrendingUp,
  Target,
  BarChart3,
  Trophy,
  XCircle,
  Info,
  UsersRound,
  Megaphone,
  HeartHandshake,
  Clock3,
  TicketCheck,
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useAuth } from '@/hooks/use-auth';
import { OFFICIAL_DESIGN } from '@/lib/ui/official-design';
import { formatCurrency } from '@/lib/currency';
import {
  buildOperationalPipelineSummary,
  MOVING_ACCOUNT_ID,
} from '@/lib/deals/board-view';

interface PipelineAnalyticsProps {
  stages: PipelineStage[];
  deals: Deal[];
}

/**
 * Weighted pipeline value: value × per-stage probability.
 * First stage ≈ 10%, stages interpolate up to 90% before the final stage,
 * final stage (Won) = 100%. Lost deals excluded.
 */
function computeStageProbability(
  stage: PipelineStage,
  sortedStages: PipelineStage[]
): number {
  const n = sortedStages.length;
  if (n <= 1) return 1;
  const index = sortedStages.findIndex((s) => s.id === stage.id);
  if (index < 0) return 0;
  if (index === n - 1) return 1;
  const slots = n - 1;
  if (slots <= 1) return 0.1;
  const t = index / (slots - 1);
  return 0.1 + t * (0.9 - 0.1);
}

export function PipelineAnalytics({ stages, deals }: PipelineAnalyticsProps) {
  const { defaultCurrency, canEditSettings, accountId } = useAuth();
  const isMoving = accountId === MOVING_ACCOUNT_ID;
  const designPilot = OFFICIAL_DESIGN;
  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages]
  );

  const stats = useMemo(() => {
    const active = deals.filter((d) => d.status !== 'lost');
    const openDeals = active.filter((d) => d.status !== 'won');

    const totalCount = active.length;
    const totalValue = active.reduce((sum, d) => sum + Number(d.value || 0), 0);
    const avgValue = totalCount > 0 ? totalValue / totalCount : 0;

    const stageById = new Map(sortedStages.map((s) => [s.id, s]));
    const weightedValue = openDeals.reduce((sum, d) => {
      const stage = stageById.get(d.stage_id);
      if (!stage) return sum;
      const prob = computeStageProbability(stage, sortedStages);
      return sum + Number(d.value || 0) * prob;
    }, 0);

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const thisMonth = (d: Deal) => {
      const ts = d.updated_at ?? d.created_at;
      return ts ? new Date(ts) >= monthStart : false;
    };
    const wonThisMonth = deals.filter(
      (d) => d.status === 'won' && thisMonth(d)
    ).length;
    const lostThisMonth = deals.filter(
      (d) => d.status === 'lost' && thisMonth(d)
    ).length;

    return {
      totalCount,
      totalValue,
      avgValue,
      weightedValue,
      wonThisMonth,
      lostThisMonth,
    };
  }, [deals, sortedStages]);

  const operational = useMemo(
    () => buildOperationalPipelineSummary(sortedStages, deals, accountId),
    [accountId, deals, sortedStages]
  );

  return (
    <TooltipProvider>
      <div className={designPilot ? 'domina-pipeline-metrics space-y-2' : 'space-y-3'}>
        <section
          aria-labelledby="pipeline-operational-summary"
          className={designPilot ? 'border-border bg-card rounded-lg border p-3' : 'border-border bg-card/60 rounded-xl border p-4'}
        >
          <div className={designPilot ? 'mb-2' : 'mb-3'}>
            <h2
              id="pipeline-operational-summary"
              className="text-foreground text-sm font-semibold"
            >
              Resumo operacional
            </h2>
            <p className="text-muted-foreground text-xs">
              Origens principais e avanço comercial dos leads deste funil.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
            <Metric
              icon={<UsersRound className="h-4 w-4 text-blue-400" />}
              label="Base de contatos"
              value={String(operational.baseContacts)}
              tooltip="Leads únicos deste funil cujo contato possui a etiqueta BASE DE CONTATOS. Um mesmo lead pode também possuir a etiqueta TRÁFEGO PAGO."
            />
            <Metric
              icon={<Megaphone className="h-4 w-4 text-purple-400" />}
              label="Tráfego pago"
              value={String(operational.paidTraffic)}
              tooltip="Leads únicos deste funil cujo contato possui a etiqueta TRÁFEGO PAGO."
            />
            <Metric
              icon={<HeartHandshake className="h-4 w-4 text-amber-400" />}
              label="Interessados"
              value={String(operational.interested)}
              tooltip={isMoving
                ? 'Negócios que estão na etapa Interessado / Reunião deste funil.'
                : 'Leads únicos que estão atualmente na etapa Interessado deste funil.'}
            />
            <Metric
              icon={<Clock3 className="h-4 w-4 text-orange-400" />}
              label="Pagamento pendente"
              value={String(operational.paymentPending)}
              tooltip="Leads únicos que estão atualmente na etapa Pagamento pendente deste funil."
            />
            <Metric
              icon={<TicketCheck className="h-4 w-4 text-emerald-400" />}
              label="Comprou"
              value={String(operational.purchased)}
              tooltip={isMoving
                ? 'Negócios com status Ganho neste funil, em qualquer etapa.'
                : 'Leads únicos que estão atualmente na etapa Comprou deste funil.'}
            />
          </div>
        </section>

        <details open={!designPilot} className={designPilot ? 'border-border bg-card rounded-lg border' : ''}>
          <summary className={designPilot ? 'text-foreground hover:bg-muted/50 cursor-pointer px-4 py-3 text-sm font-medium' : 'hidden'}>
            Mais indicadores · receita e resultados
          </summary>
          <div
            className={`border-border grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 ${
              canEditSettings ? 'xl:grid-cols-6' : 'xl:grid-cols-3'
            } ${designPilot ? 'border-t' : 'bg-card/60 rounded-xl border'}`}
          >
          <Metric
            icon={<BarChart3 className="text-muted-foreground h-4 w-4" />}
            label="Total de negócios"
            value={String(stats.totalCount)}
            tooltip="Quantidade de negócios neste funil que não estão marcados como perdidos. Negócios ganhos ainda entram na conta."
          />
          {canEditSettings && (
            <>
              <Metric
                icon={<DollarSign className="text-primary h-4 w-4" />}
                label="Valor do funil"
                value={formatCurrency(stats.totalValue, defaultCurrency)}
                tooltip="Soma dos valores de todos os negócios deste funil, excluindo negócios marcados como perdidos."
              />
              <Metric
                icon={<Target className="h-4 w-4 text-blue-400" />}
                label="Ticket médio"
                value={formatCurrency(stats.avgValue, defaultCurrency)}
                tooltip="Valor do funil dividido pelo total de negócios: o valor médio de um negócio não perdido."
              />
              <Metric
                icon={<TrendingUp className="h-4 w-4 text-purple-400" />}
                label="Valor ponderado"
                value={formatCurrency(stats.weightedValue, defaultCurrency)}
                tooltip="Receita esperada: valor de cada negócio aberto multiplicado pela probabilidade da etapa. A primeira etapa vale cerca de 10%, as seguintes avançam até 90% e Ganho vale 100%. Perdidos são excluídos."
              />
            </>
          )}
          <Metric
            icon={<Trophy className="text-primary h-4 w-4" />}
            label="Ganhos no mês"
            value={String(stats.wonThisMonth)}
            tooltip="Negócios marcados como ganhos desde o primeiro dia do mês atual."
          />
          <Metric
            icon={<XCircle className="h-4 w-4 text-red-400" />}
            label="Perdidos no mês"
            value={String(stats.lostThisMonth)}
            tooltip="Negócios marcados como perdidos desde o primeiro dia do mês atual."
          />
          </div>
        </details>
      </div>
    </TooltipProvider>
  );
}

function Metric({
  icon,
  label,
  value,
  tooltip,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tooltip: string;
}) {
  return (
    <div className="bg-muted/50 rounded-lg p-3">
      <div className="domina-metric-label text-muted-foreground flex items-center gap-1.5 text-[10px] font-medium tracking-wide uppercase">
        {icon}
        <span>{label}</span>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={`Como ${label} é calculado`}
                className="text-muted-foreground hover:text-foreground ml-auto focus:outline-none"
              />
            }
          >
            <Info className="h-3 w-3" />
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-left">
            {tooltip}
          </TooltipContent>
        </Tooltip>
      </div>
      <p className="domina-metric-value text-foreground mt-1 text-base font-semibold">{value}</p>
    </div>
  );
}
