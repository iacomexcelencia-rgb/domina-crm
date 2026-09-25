'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CalendarRange,
  Clock3,
  DollarSign,
  Filter,
  Flag,
  Gauge,
  Loader2,
  RefreshCw,
  Save,
  Target,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';

import type {
  AnalyticsFilters,
  AnalyticsGoal,
  AnalyticsOrigin,
  AnalyticsPayload,
} from '@/lib/analytics/types';
import { defaultAnalyticsRange } from '@/lib/analytics/filters';
import { useAuth } from '@/hooks/use-auth';
import { formatCurrency } from '@/lib/currency';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

const ORIGIN_LABELS: Record<AnalyticsOrigin, string> = {
  unknown: 'Origem desconhecida',
  radar: 'Radar',
  campaign: 'Campanha',
  whatsapp: 'WhatsApp',
  manual: 'Manual',
  import: 'Importação',
  webchat: 'Webchat',
  instagram: 'Instagram',
  messenger: 'Messenger',
  email: 'E-mail',
};

function initialFilters(): AnalyticsFilters {
  const range = defaultAnalyticsRange();
  return {
    ...range,
    pipelineId: null,
    assigneeId: null,
    origin: null,
    channel: null,
  };
}

function buildQuery(filters: AnalyticsFilters) {
  const params = new URLSearchParams({ from: filters.from, to: filters.to });
  if (filters.pipelineId) params.set('pipelineId', filters.pipelineId);
  if (filters.assigneeId) params.set('assigneeId', filters.assigneeId);
  if (filters.origin) params.set('origin', filters.origin);
  if (filters.channel) params.set('channel', filters.channel);
  return params.toString();
}

export function AdvancedAnalyticsDashboard() {
  const { defaultCurrency } = useAuth();
  const [filters, setFilters] = useState<AnalyticsFilters>(initialFilters);
  const [draft, setDraft] = useState<AnalyticsFilters>(initialFilters);
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshToken, setRefreshToken] = useState(0);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(
        `/api/analytics/advanced?${buildQuery(filters)}`,
        {
          cache: 'no-store',
        }
      );
      const payload = (await response.json().catch(() => null)) as {
        analytics?: AnalyticsPayload;
        error?: string;
      } | null;
      if (!response.ok || !payload?.analytics) {
        throw new Error(
          payload?.error || 'Não foi possível carregar o painel.'
        );
      }
      setData(payload.analytics);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao carregar analytics.'
      );
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void refreshToken;
    void loadAnalytics();
  }, [loadAnalytics, refreshToken]);

  const refresh = () => setRefreshToken((value) => value + 1);
  const applyFilters = () => setFilters(draft);

  return (
    <div className="space-y-6">
      <header className="relative overflow-hidden rounded-3xl border border-white/10 bg-[linear-gradient(125deg,oklch(0.15_0.065_263),oklch(0.25_0.12_264))] px-6 py-7 text-white shadow-[0_28px_80px_-46px_oklch(0.08_0.06_263/0.9)] sm:px-8">
        <div className="pointer-events-none absolute -top-24 -right-20 size-64 rounded-full border border-white/10 shadow-[0_0_90px_oklch(0.62_0.22_264/0.24)]" />
        <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <p className="mb-2 text-[11px] font-semibold tracking-[0.18em] text-[oklch(0.82_0.12_82)] uppercase">
              DOMINA Avançado · Parte 3
            </p>
            <h1 className="text-3xl font-bold">Analytics, metas e previsão</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/68">
              Conversão, velocidade comercial, SLA e receita calculados no
              servidor com isolamento por empresa.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={refresh}
            disabled={loading}
            className="border-white/15 bg-white/8 text-white hover:bg-white/14 hover:text-white"
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            Atualizar
          </Button>
        </div>
      </header>

      <AnalyticsFiltersCard
        draft={draft}
        setDraft={setDraft}
        data={data}
        loading={loading}
        onApply={applyFilters}
      />

      {loading && !data ? <DashboardSkeleton /> : null}
      {data ? (
        <>
          <SummaryGrid data={data} currency={defaultCurrency} />
          <GoalsSection
            data={data}
            currency={defaultCurrency}
            onChanged={refresh}
          />

          <div className="grid gap-5 xl:grid-cols-2">
            <StageConversionCard data={data} />
            <ForecastCard data={data} currency={defaultCurrency} />
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <PerformanceCard data={data} currency={defaultCurrency} />
            <OutcomeCard data={data} currency={defaultCurrency} />
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            <OriginsCard data={data} currency={defaultCurrency} />
            <ChannelsCard data={data} currency={defaultCurrency} />
            <RadarCard data={data} currency={defaultCurrency} />
          </div>

          <CampaignsCard data={data} currency={defaultCurrency} />
        </>
      ) : null}
    </div>
  );
}

function AnalyticsFiltersCard({
  draft,
  setDraft,
  data,
  loading,
  onApply,
}: {
  draft: AnalyticsFilters;
  setDraft: React.Dispatch<React.SetStateAction<AnalyticsFilters>>;
  data: AnalyticsPayload | null;
  loading: boolean;
  onApply: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Filter className="text-primary size-4" /> Filtros
        </CardTitle>
        <CardDescription>
          Período de criação do negócio. Os demais filtros refinam o mesmo
          conjunto, sem cruzar empresas.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
        <FilterField label="De">
          <input
            type="date"
            value={draft.from}
            onChange={(event) =>
              setDraft((current) => ({ ...current, from: event.target.value }))
            }
            className="analytics-input"
          />
        </FilterField>
        <FilterField label="Até">
          <input
            type="date"
            value={draft.to}
            onChange={(event) =>
              setDraft((current) => ({ ...current, to: event.target.value }))
            }
            className="analytics-input"
          />
        </FilterField>
        <FilterField label="Funil">
          <select
            value={draft.pipelineId ?? ''}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                pipelineId: event.target.value || null,
              }))
            }
            className="analytics-input"
          >
            <option value="">Todos</option>
            {data?.filterOptions.pipelines.map((pipeline) => (
              <option key={pipeline.id} value={pipeline.id}>
                {pipeline.name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Responsável">
          <select
            value={draft.assigneeId ?? ''}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                assigneeId: event.target.value || null,
              }))
            }
            className="analytics-input"
          >
            <option value="">Todos</option>
            {data?.filterOptions.assignees.map((assignee) => (
              <option key={assignee.id} value={assignee.id}>
                {assignee.name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Origem">
          <select
            value={draft.origin ?? ''}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                origin: (event.target.value || null) as AnalyticsOrigin | null,
              }))
            }
            className="analytics-input"
          >
            <option value="">Todas</option>
            {(
              data?.filterOptions.origins ??
              (Object.keys(ORIGIN_LABELS) as AnalyticsOrigin[])
            ).map((origin) => (
              <option key={origin} value={origin}>
                {ORIGIN_LABELS[origin]}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Canal">
          <select
            value={draft.channel ?? ''}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                channel: event.target.value || null,
              }))
            }
            className="analytics-input"
          >
            <option value="">Todos</option>
            {data?.filterOptions.channels.map((channel) => (
              <option key={channel.key} value={channel.key}>
                {channel.label}
              </option>
            ))}
          </select>
        </FilterField>
        <div className="md:col-span-2 xl:col-span-6 xl:justify-self-end">
          <Button type="button" onClick={onApply} disabled={loading}>
            {loading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CalendarRange className="size-4" />
            )}
            Aplicar filtros
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function FilterField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="space-y-1.5 text-xs font-medium">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function SummaryGrid({
  data,
  currency,
}: {
  data: AnalyticsPayload;
  currency: string;
}) {
  const summary = data.summary;
  const items = [
    {
      label: 'Receita ganha',
      value: formatCurrency(summary.wonRevenue, currency),
      icon: DollarSign,
    },
    {
      label: 'Forecast ponderado',
      value: formatCurrency(summary.weightedForecast, currency),
      icon: TrendingUp,
    },
    {
      label: 'Conversão ganha',
      value: percent(
        summary.totalDeals
          ? (summary.wonDeals / summary.totalDeals) * 100
          : null
      ),
      icon: Target,
    },
    {
      label: 'Ciclo médio',
      value:
        summary.averageCycleDays == null
          ? '—'
          : `${summary.averageCycleDays} dias`,
      icon: Clock3,
    },
    {
      label: 'SLA atendido',
      value: percent(summary.slaCompliancePercent),
      icon: Gauge,
    },
    {
      label: 'Negócios parados',
      value: String(summary.stalledDeals),
      icon: Flag,
    },
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
      {items.map((item) => (
        <Card key={item.label} size="sm" className="min-h-28">
          <CardContent className="flex h-full flex-col justify-between gap-3">
            <div className="text-muted-foreground flex items-center gap-2 text-xs">
              <item.icon className="text-primary size-4" /> {item.label}
            </div>
            <p className="text-foreground text-xl font-semibold tabular-nums">
              {item.value}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function GoalsSection({
  data,
  currency,
  onChanged,
}: {
  data: AnalyticsPayload;
  currency: string;
  onChanged: () => void;
}) {
  const [month, setMonth] = useState(() =>
    new Date().toISOString().slice(0, 7)
  );
  const [pipelineId, setPipelineId] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [revenueTarget, setRevenueTarget] = useState('');
  const [wonDealsTarget, setWonDealsTarget] = useState('');
  const [saving, setSaving] = useState(false);

  const revenueProgress = progress(
    data.summary.wonRevenue,
    data.summary.goalRevenueTarget
  );
  const dealsProgress = progress(
    data.summary.wonDeals,
    data.summary.goalWonDealsTarget
  );

  async function saveGoal() {
    setSaving(true);
    try {
      const response = await fetch('/api/analytics/goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          month,
          pipelineId: pipelineId || null,
          assigneeId: assigneeId || null,
          revenueTarget: Number(revenueTarget || 0),
          wonDealsTarget: Number(wonDealsTarget || 0),
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok)
        throw new Error(payload?.error || 'Não foi possível salvar a meta.');
      toast.success('Meta mensal salva.');
      onChanged();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao salvar meta.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function removeGoal(goal: AnalyticsGoal) {
    const response = await fetch(`/api/analytics/goals/${goal.id}`, {
      method: 'DELETE',
    });
    if (!response.ok) {
      toast.error('Não foi possível remover a meta.');
      return;
    }
    toast.success('Meta removida.');
    onChanged();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Target className="text-primary size-4" /> Metas mensais
        </CardTitle>
        <CardDescription>
          Metas gerais ou segmentadas por funil e responsável.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-4 lg:grid-cols-2">
          <GoalProgress
            label="Receita ganha"
            current={formatCurrency(data.summary.wonRevenue, currency)}
            target={formatCurrency(data.summary.goalRevenueTarget, currency)}
            value={revenueProgress}
          />
          <GoalProgress
            label="Negócios ganhos"
            current={String(data.summary.wonDeals)}
            target={String(data.summary.goalWonDealsTarget)}
            value={dealsProgress}
          />
        </div>
        <div className="border-border bg-muted/30 grid gap-3 rounded-2xl border p-4 md:grid-cols-2 xl:grid-cols-6">
          <FilterField label="Mês">
            <input
              type="month"
              className="analytics-input"
              value={month}
              onChange={(event) => setMonth(event.target.value)}
            />
          </FilterField>
          <FilterField label="Funil">
            <select
              className="analytics-input"
              value={pipelineId}
              onChange={(event) => setPipelineId(event.target.value)}
            >
              <option value="">Geral</option>
              {data.filterOptions.pipelines.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="Responsável">
            <select
              className="analytics-input"
              value={assigneeId}
              onChange={(event) => setAssigneeId(event.target.value)}
            >
              <option value="">Equipe</option>
              {data.filterOptions.assignees.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </FilterField>
          <FilterField label="Meta de receita">
            <input
              type="number"
              min="0"
              step="0.01"
              className="analytics-input"
              value={revenueTarget}
              onChange={(event) => setRevenueTarget(event.target.value)}
            />
          </FilterField>
          <FilterField label="Negócios ganhos">
            <input
              type="number"
              min="0"
              step="1"
              className="analytics-input"
              value={wonDealsTarget}
              onChange={(event) => setWonDealsTarget(event.target.value)}
            />
          </FilterField>
          <div className="flex items-end">
            <Button
              type="button"
              className="w-full"
              onClick={saveGoal}
              disabled={saving}
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4" />
              )}{' '}
              Salvar meta
            </Button>
          </div>
        </div>
        {data.goals.length ? (
          <div className="divide-border border-border divide-y rounded-xl border">
            {data.goals.map((goal) => (
              <div
                key={goal.id}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="text-sm font-medium">
                    {monthLabel(goal.month)} ·{' '}
                    {goal.pipelineName ?? 'Todos os funis'}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {goal.assigneeName ?? 'Equipe'} ·{' '}
                    {formatCurrency(goal.revenueTarget, currency)} ·{' '}
                    {goal.wonDealsTarget} ganhos
                  </p>
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Remover meta"
                  onClick={() => void removeGoal(goal)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            Nenhuma meta cadastrada para o período.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function GoalProgress({
  label,
  current,
  target,
  value,
}: {
  label: string;
  current: string;
  target: string;
  value: number;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-xs">{label}</p>
          <p className="text-lg font-semibold tabular-nums">{current}</p>
        </div>
        <p className="text-muted-foreground text-xs">meta {target}</p>
      </div>
      <div className="bg-muted h-2 overflow-hidden rounded-full">
        <div
          className="bg-primary h-full rounded-full transition-all"
          style={{ width: `${value}%` }}
        />
      </div>
      <p className="text-muted-foreground text-right text-[11px]">
        {value.toFixed(0)}%
      </p>
    </div>
  );
}

function StageConversionCard({ data }: { data: AnalyticsPayload }) {
  const max = Math.max(
    1,
    ...data.stageConversion.map((row) => row.enteredDeals)
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Conversão por etapa</CardTitle>
        <CardDescription>
          Avanço para uma etapa posterior ou negócio ganho, usando o histórico
          comercial.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.stageConversion.length ? (
          data.stageConversion.map((row) => (
            <div key={row.stageId} className="space-y-1.5">
              <div className="flex justify-between gap-3 text-xs">
                <span className="font-medium">
                  {row.stageName}
                  <span className="text-muted-foreground ml-1">
                    · {row.pipelineName}
                  </span>
                </span>
                <span className="tabular-nums">
                  {row.enteredDeals} entradas · {percent(row.conversionPercent)}
                </span>
              </div>
              <div className="bg-muted h-2 overflow-hidden rounded-full">
                <div
                  className="h-full rounded-full bg-[linear-gradient(90deg,var(--primary),oklch(0.72_0.16_210))]"
                  style={{ width: `${(row.enteredDeals / max) * 100}%` }}
                />
              </div>
              <p className="text-muted-foreground text-[11px]">
                Tempo médio:{' '}
                {row.averageHours == null
                  ? 'sem histórico suficiente'
                  : duration(row.averageHours)}
              </p>
            </div>
          ))
        ) : (
          <EmptyCopy />
        )}
      </CardContent>
    </Card>
  );
}

function ForecastCard({
  data,
  currency,
}: {
  data: AnalyticsPayload;
  currency: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Previsão ponderada</CardTitle>
        <CardDescription>
          Fórmula explícita: valor aberto × probabilidade da etapa ÷ 100.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {data.forecast.stages.length ? (
          data.forecast.stages.map((row) => (
            <div
              key={row.stageId}
              className="border-border rounded-xl border p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">{row.stageName}</p>
                  <p className="text-muted-foreground text-xs">
                    {row.pipelineName} · {row.dealCount} negócios
                  </p>
                </div>
                <span className="bg-primary/10 text-primary rounded-full px-2 py-1 text-xs font-semibold">
                  {row.probability}%
                </span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-muted-foreground">Valor aberto</p>
                  <p className="font-medium tabular-nums">
                    {formatCurrency(row.openValue, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Ponderado</p>
                  <p className="font-semibold tabular-nums">
                    {formatCurrency(row.weightedValue, currency)}
                  </p>
                </div>
              </div>
            </div>
          ))
        ) : (
          <EmptyCopy />
        )}
      </CardContent>
    </Card>
  );
}

function PerformanceCard({
  data,
  currency,
}: {
  data: AnalyticsPayload;
  currency: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="text-primary size-4" /> Desempenho por responsável
        </CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="text-muted-foreground border-border border-b">
            <tr>
              <th className="pb-2 font-medium">Responsável</th>
              <th className="pb-2 text-right font-medium">Ganhos</th>
              <th className="pb-2 text-right font-medium">Perdas</th>
              <th className="pb-2 text-right font-medium">Receita</th>
              <th className="pb-2 text-right font-medium">Forecast</th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {data.performance.map((row) => (
              <tr key={row.assigneeId ?? 'unassigned'}>
                <td className="py-3 font-medium">{row.assigneeName}</td>
                <td className="py-3 text-right tabular-nums">{row.wonDeals}</td>
                <td className="py-3 text-right tabular-nums">
                  {row.lostDeals}
                </td>
                <td className="py-3 text-right tabular-nums">
                  {formatCurrency(row.wonRevenue, currency)}
                </td>
                <td className="py-3 text-right tabular-nums">
                  {formatCurrency(row.weightedForecast, currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.performance.length ? <EmptyCopy /> : null}
      </CardContent>
    </Card>
  );
}

function OutcomeCard({
  data,
  currency,
}: {
  data: AnalyticsPayload;
  currency: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Ganhos e perdas por motivo</CardTitle>
        <CardDescription>
          Sem motivo registrado, o painel mantém “Motivo não informado”.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {data.outcomes.length ? (
          data.outcomes.map((row, index) => (
            <div
              key={`${row.status}-${row.reason}-${index}`}
              className="border-border flex items-center justify-between gap-4 rounded-xl border px-3 py-2.5"
            >
              <div>
                <p className="text-sm font-medium">{row.reason}</p>
                <p
                  className={cn(
                    'text-xs',
                    row.status === 'won' ? 'text-emerald-500' : 'text-rose-500'
                  )}
                >
                  {row.status === 'won' ? 'Ganho' : 'Perdido'} · {row.dealCount}
                </p>
              </div>
              <p className="text-sm font-medium tabular-nums">
                {formatCurrency(row.value, currency)}
              </p>
            </div>
          ))
        ) : (
          <EmptyCopy />
        )}
      </CardContent>
    </Card>
  );
}

function OriginsCard({
  data,
  currency,
}: {
  data: AnalyticsPayload;
  currency: string;
}) {
  return (
    <CompactListCard
      title="Origem dos leads"
      description="Somente atribuições com evidência."
    >
      {data.origins.map((row) => (
        <MetricRow
          key={row.origin}
          label={ORIGIN_LABELS[row.origin]}
          detail={`${row.dealCount} negócios · ${row.wonDeals} ganhos`}
          value={formatCurrency(row.wonRevenue, currency)}
        />
      ))}
      {!data.origins.length ? <EmptyCopy /> : null}
    </CompactListCard>
  );
}

function ChannelsCard({
  data,
  currency,
}: {
  data: AnalyticsPayload;
  currency: string;
}) {
  return (
    <CompactListCard
      title="Retorno por canal"
      description="Receita dos negócios vinculados ao canal."
    >
      {data.channels.map((row) => (
        <MetricRow
          key={row.channelKey}
          label={row.channelLabel}
          detail={`${row.dealCount} negócios · ${row.wonDeals} ganhos`}
          value={formatCurrency(row.wonRevenue, currency)}
        />
      ))}
      {!data.channels.length ? <EmptyCopy /> : null}
    </CompactListCard>
  );
}

function RadarCard({
  data,
  currency,
}: {
  data: AnalyticsPayload;
  currency: string;
}) {
  return (
    <CompactListCard
      title="Retorno do Radar"
      description="Conversões ligadas diretamente ao prospect."
    >
      <MetricRow
        label="Prospects encontrados"
        value={String(data.radar.prospects)}
      />
      <MetricRow
        label="Convertidos em negócio"
        value={String(data.radar.convertedDeals)}
      />
      <MetricRow label="Negócios ganhos" value={String(data.radar.wonDeals)} />
      <MetricRow
        label="Receita ganha"
        value={formatCurrency(data.radar.wonRevenue, currency)}
      />
    </CompactListCard>
  );
}

function CampaignsCard({
  data,
  currency,
}: {
  data: AnalyticsPayload;
  currency: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Retorno de campanhas</CardTitle>
        <CardDescription>
          Entrega e resposta são dados do provedor. Receita aparece somente
          quando houver atribuição explícita ao negócio.
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-xs">
          <thead className="text-muted-foreground border-border border-b">
            <tr>
              <th className="pb-2 font-medium">Campanha</th>
              <th className="pb-2 text-right font-medium">Destinatários</th>
              <th className="pb-2 text-right font-medium">Entregues</th>
              <th className="pb-2 text-right font-medium">Lidas</th>
              <th className="pb-2 text-right font-medium">Respostas</th>
              <th className="pb-2 text-right font-medium">Receita atribuída</th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {data.campaigns.map((campaign) => (
              <tr key={campaign.campaignId}>
                <td className="py-3 font-medium">{campaign.name}</td>
                <td className="py-3 text-right tabular-nums">
                  {campaign.totalRecipients}
                </td>
                <td className="py-3 text-right tabular-nums">
                  {campaign.delivered}
                </td>
                <td className="py-3 text-right tabular-nums">
                  {campaign.read}
                </td>
                <td className="py-3 text-right tabular-nums">
                  {campaign.replied}
                </td>
                <td className="py-3 text-right tabular-nums">
                  {formatCurrency(campaign.attributedRevenue, currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.campaigns.length ? <EmptyCopy /> : null}
      </CardContent>
    </Card>
  );
}

function CompactListCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">{children}</CardContent>
    </Card>
  );
}
function MetricRow({
  label,
  detail,
  value,
}: {
  label: string;
  detail?: string;
  value: string;
}) {
  return (
    <div className="border-border flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5">
      <div>
        <p className="text-sm font-medium">{label}</p>
        {detail ? (
          <p className="text-muted-foreground text-[11px]">{detail}</p>
        ) : null}
      </div>
      <p className="text-sm font-semibold tabular-nums">{value}</p>
    </div>
  );
}
function EmptyCopy() {
  return (
    <p className="text-muted-foreground py-6 text-center text-sm">
      Ainda não há dados suficientes neste período.
    </p>
  );
}
function DashboardSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
      {Array.from({ length: 6 }).map((_, index) => (
        <div key={index} className="bg-muted h-28 animate-pulse rounded-xl" />
      ))}
    </div>
  );
}
function percent(value: number | null) {
  return value == null ? '—' : `${value.toFixed(1)}%`;
}
function progress(current: number, target: number) {
  return target <= 0 ? 0 : Math.min(100, (current / target) * 100);
}
function duration(hours: number) {
  return hours < 24
    ? `${hours.toFixed(1)}h`
    : `${(hours / 24).toFixed(1)} dias`;
}
function monthLabel(value: string) {
  const [year, month] = value.slice(0, 7).split('-').map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
  });
}
