'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  BarChart3,
  Building2,
  CircleDollarSign,
  CreditCard,
  Gauge,
  Megaphone,
  MessageCircle,
  RefreshCw,
  TrendingDown,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  SaasDashboard,
  SaasDashboardPeriod,
} from '@/lib/platform/saas-dashboard';

const PERIOD_LABELS: Record<SaasDashboardPeriod, string> = {
  '7d': 'Últimos 7 dias',
  '30d': 'Últimos 30 dias',
  '90d': 'Últimos 90 dias',
  year: 'Este ano',
};

const STATUS_LABELS: Record<string, string> = {
  active: 'Ativas',
  lifetime: 'Vitalícias',
  past_due: 'Em atraso',
  expired: 'Expiradas',
  canceled: 'Canceladas',
  trialing: 'Temporárias',
};

const STATUS_COLORS: Record<string, string> = {
  active: 'bg-emerald-500',
  lifetime: 'bg-blue-500',
  past_due: 'bg-amber-500',
  expired: 'bg-slate-400',
  canceled: 'bg-rose-500',
  trialing: 'bg-violet-500',
};

function formatMoney(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

function formatDateTime(value: string | null) {
  if (!value) return 'Nunca registrado';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function Trend({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <span className="text-muted-foreground text-xs">Sem base anterior</span>
    );
  }
  const positive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium ${
        positive ? 'text-emerald-600' : 'text-rose-600'
      }`}
    >
      {positive ? (
        <ArrowUpRight className="size-3.5" />
      ) : (
        <ArrowDownRight className="size-3.5" />
      )}
      {Math.abs(value).toLocaleString('pt-BR')}% vs. período anterior
    </span>
  );
}

function MetricCard({
  label,
  value,
  detail,
  icon: Icon,
  trend,
  tone = 'blue',
}: {
  label: string;
  value: string;
  detail?: string;
  icon: typeof Banknote;
  trend?: number | null;
  tone?: 'blue' | 'green' | 'amber' | 'violet' | 'rose';
}) {
  const tones = {
    blue: 'bg-blue-500/10 text-blue-600',
    green: 'bg-emerald-500/10 text-emerald-600',
    amber: 'bg-amber-500/10 text-amber-600',
    violet: 'bg-violet-500/10 text-violet-600',
    rose: 'bg-rose-500/10 text-rose-600',
  };

  return (
    <Card className="overflow-hidden">
      <CardContent className="space-y-3 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {label}
            </p>
            <p className="mt-1 text-2xl font-semibold tracking-tight">
              {value}
            </p>
          </div>
          <div className={`rounded-xl p-2.5 ${tones[tone]}`}>
            <Icon className="size-5" />
          </div>
        </div>
        {trend !== undefined ? (
          <Trend value={trend} />
        ) : (
          <p className="text-muted-foreground text-xs">{detail}</p>
        )}
      </CardContent>
    </Card>
  );
}

function LoadingCards() {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: 8 }).map((_, index) => (
        <Card key={index}>
          <CardContent className="p-5">
            <div className="bg-muted h-4 w-24 animate-pulse rounded" />
            <div className="bg-muted mt-3 h-8 w-32 animate-pulse rounded" />
            <div className="bg-muted mt-4 h-3 w-40 animate-pulse rounded" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function SaasCommandCenter() {
  const [period, setPeriod] = useState<SaasDashboardPeriod>('30d');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [dashboard, setDashboard] = useState<SaasDashboard | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    async function loadDashboard() {
      try {
        const response = await fetch(
          `/api/platform/saas-dashboard?period=${period}`,
          { signal: controller.signal }
        );
        const json = await response.json().catch(() => null);
        if (controller.signal.aborted) return;

        if (!response.ok || !json?.dashboard) {
          setError(
            json?.error ?? 'Não foi possível carregar a visão executiva.'
          );
          setLoading(false);
          return;
        }

        setDashboard(json.dashboard);
        setWarnings(json.warnings ?? []);
        setLoading(false);
      } catch (loadError) {
        if (controller.signal.aborted) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Não foi possível carregar a visão executiva.'
        );
        setLoading(false);
      }
    }

    void loadDashboard();
    return () => controller.abort();
  }, [period, refreshVersion]);

  function changePeriod(value: SaasDashboardPeriod | null) {
    if (!value) return;
    setLoading(true);
    setError(null);
    setPeriod(value);
  }

  function refreshDashboard() {
    setLoading(true);
    setError(null);
    setRefreshVersion((current) => current + 1);
  }

  const chartData = useMemo(
    () =>
      (dashboard?.monthly ?? []).map((item) => ({
        ...item,
        revenue: item.revenueCents / 100,
      })),
    [dashboard]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Visão executiva</h2>
          <p className="text-muted-foreground text-sm">
            Receita, crescimento, utilização e saúde da operação.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={period}
            onValueChange={changePeriod}
          >
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(PERIOD_LABELS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" onClick={refreshDashboard}>
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="sr-only">Atualizar indicadores</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div className="border-destructive/30 bg-destructive/10 text-destructive rounded-xl border p-4 text-sm">
          {error}
        </div>
      ) : null}

      {warnings.length ? (
        <div className="rounded-xl border border-amber-300/50 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          Alguns indicadores ainda não possuem dados completos:{' '}
          {warnings.join(', ')}.
        </div>
      ) : null}

      {loading && !dashboard ? (
        <LoadingCards />
      ) : dashboard ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label="MRR contratado"
              value={formatMoney(dashboard.metrics.mrrCents)}
              detail={dashboard.metrics.managedActiveAccounts
                ? `${formatMoney(dashboard.metrics.managedMrrCents)} da Operação 360 · ${dashboard.metrics.managedActiveAccounts} empresa(s)`
                : 'Contratos mensais ativos'}
              icon={CircleDollarSign}
              tone="green"
            />
            <MetricCard
              label="Receita confirmada"
              value={formatMoney(dashboard.metrics.revenueCents)}
              detail="Pagamentos registrados no CRM"
              icon={Banknote}
              trend={dashboard.metrics.revenueChangePercent}
              tone="blue"
            />
            <MetricCard
              label="Assinantes ativos"
              value={dashboard.metrics.activeSubscribers.toLocaleString(
                'pt-BR'
              )}
              detail={`${dashboard.metrics.lifetimeAccounts} conta(s) vitalícia(s), fora do MRR`}
              icon={Users}
              tone="violet"
            />
            <MetricCard
              label="Ticket médio"
              value={formatMoney(dashboard.metrics.arpaCents)}
              detail="MRR dividido pelas assinaturas ativas"
              icon={CreditCard}
              tone="blue"
            />
            <MetricCard
              label="A receber"
              value={formatMoney(dashboard.metrics.pendingRevenueCents)}
              detail="Cobranças pendentes, aguardando ou vencidas"
              icon={Gauge}
              tone="amber"
            />
            <MetricCard
              label="Novas contas"
              value={dashboard.metrics.newAccounts.toLocaleString('pt-BR')}
              icon={UserPlus}
              trend={dashboard.metrics.newAccountsChangePercent}
              tone="green"
            />
            <MetricCard
              label="Inadimplentes"
              value={dashboard.metrics.pastDueAccounts.toLocaleString('pt-BR')}
              detail="Contas com pagamento em atraso"
              icon={AlertTriangle}
              tone="rose"
            />
            <MetricCard
              label="Churn do período"
              value={`${dashboard.metrics.churnRate.toLocaleString('pt-BR')}%`}
              detail={`${dashboard.metrics.cancellations} cancelamento(s) no período`}
              icon={TrendingDown}
              tone="rose"
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <BarChart3 className="text-primary size-4" />
                  Crescimento nos últimos 6 meses
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={chartData}
                      margin={{ left: 0, right: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="month"
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        yAxisId="money"
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(value) => `R$ ${value}`}
                        width={68}
                      />
                      <YAxis
                        yAxisId="accounts"
                        orientation="right"
                        allowDecimals={false}
                        tickLine={false}
                        axisLine={false}
                        width={28}
                      />
                      <Tooltip
                        formatter={(value, name) =>
                          name === 'Receita'
                            ? [
                                new Intl.NumberFormat('pt-BR', {
                                  style: 'currency',
                                  currency: 'BRL',
                                }).format(Number(value)),
                                name,
                              ]
                            : [value, name]
                        }
                      />
                      <Bar
                        yAxisId="money"
                        dataKey="revenue"
                        name="Receita"
                        fill="var(--primary)"
                        radius={[6, 6, 0, 0]}
                      />
                      <Line
                        yAxisId="accounts"
                        type="monotone"
                        dataKey="newAccounts"
                        name="Novas contas"
                        stroke="#10b981"
                        strokeWidth={3}
                        dot={{ r: 4 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
                <div className="text-muted-foreground mt-2 flex flex-wrap gap-4 text-xs">
                  <span className="flex items-center gap-1.5">
                    <span className="bg-primary size-2.5 rounded-sm" /> Receita
                    confirmada
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full bg-emerald-500" />{' '}
                    Novas contas
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Building2 className="text-primary size-4" />
                  Situação das contas
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  {dashboard.statusDistribution.map((item) => (
                    <div
                      key={item.status}
                      className={STATUS_COLORS[item.status]}
                      style={{
                        width: `${dashboard.metrics.totalAccounts ? (item.count / dashboard.metrics.totalAccounts) * 100 : 0}%`,
                      }}
                    />
                  ))}
                </div>
                <div className="space-y-2.5">
                  {dashboard.statusDistribution.map((item) => (
                    <div
                      key={item.status}
                      className="flex items-center justify-between text-sm"
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`size-2.5 rounded-full ${STATUS_COLORS[item.status]}`}
                        />
                        {STATUS_LABELS[item.status]}
                      </span>
                      <span className="font-semibold">{item.count}</span>
                    </div>
                  ))}
                </div>
                <div className="bg-muted/40 rounded-xl border p-3">
                  <div className="flex items-center justify-between text-sm">
                    <span>Total de empresas</span>
                    <strong>{dashboard.metrics.totalAccounts}</strong>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Activity className="text-primary size-4" />
                  Uso do produto
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3">
                {[
                  [
                    'Workspaces ativos em 7 dias',
                    dashboard.metrics.activeWorkspaces7d,
                  ],
                  ['Contatos criados', dashboard.metrics.contactsCreated],
                  ['Negócios criados', dashboard.metrics.dealsCreated],
                  [
                    'Conversas iniciadas',
                    dashboard.metrics.conversationsCreated,
                  ],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className="bg-muted/40 rounded-xl border p-3"
                  >
                    <p className="text-xl font-semibold">{value}</p>
                    <p className="text-muted-foreground mt-1 text-xs leading-4">
                      {label}
                    </p>
                  </div>
                ))}
                <div className="bg-primary/5 col-span-2 flex items-center justify-between rounded-xl border p-3">
                  <span className="flex items-center gap-2 text-sm">
                    <MessageCircle className="text-primary size-4" /> WhatsApps
                    conectados
                  </span>
                  <strong>{dashboard.metrics.connectedWhatsapp}</strong>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Gauge className="text-primary size-4" />
                  Saúde da base
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {[
                  ['Saudáveis', dashboard.health.healthy, 'bg-emerald-500'],
                  ['Atenção', dashboard.health.attention, 'bg-amber-500'],
                  ['Críticas', dashboard.health.critical, 'bg-rose-500'],
                ].map(([label, value, color]) => (
                  <div key={String(label)}>
                    <div className="mb-1.5 flex items-center justify-between text-sm">
                      <span>{label}</span>
                      <strong>{value}</strong>
                    </div>
                    <div className="bg-muted h-2 overflow-hidden rounded-full">
                      <div
                        className={`h-full rounded-full ${color}`}
                        style={{
                          width: `${dashboard.metrics.activeSubscribers ? Math.min(100, (Number(value) / Math.max(1, dashboard.metrics.activeSubscribers + dashboard.metrics.lifetimeAccounts)) * 100) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-dashed">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Megaphone className="text-primary size-4" />
                  Aquisição
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-muted/40 rounded-xl border p-3">
                    <p className="text-muted-foreground text-xs">CAC</p>
                    <p className="mt-1 text-xl font-semibold">—</p>
                  </div>
                  <div className="bg-muted/40 rounded-xl border p-3">
                    <p className="text-muted-foreground text-xs">ROAS</p>
                    <p className="mt-1 text-xl font-semibold">—</p>
                  </div>
                </div>
                <p className="text-muted-foreground text-xs leading-5">
                  Aguardando integração dos investimentos em mídia e da origem
                  atribuída aos pagamentos.
                </p>
                <Badge variant="outline">Integração necessária</Badge>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <AlertTriangle className="size-4 text-amber-500" />
                Contas que pedem atenção
              </CardTitle>
            </CardHeader>
            <CardContent>
              {dashboard.risks.length ? (
                <div className="grid gap-2 md:grid-cols-2">
                  {dashboard.risks.map((risk) => (
                    <div
                      key={risk.accountId}
                      className="flex items-center justify-between gap-3 rounded-xl border p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {risk.accountName}
                        </p>
                        <p className="text-muted-foreground mt-0.5 text-xs">
                          {risk.reason}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <Badge
                          variant={
                            risk.level === 'critical'
                              ? 'destructive'
                              : 'outline'
                          }
                        >
                          {risk.level === 'critical' ? 'Crítica' : 'Atenção'}
                        </Badge>
                        <p className="text-muted-foreground mt-1 text-[11px]">
                          {formatDateTime(risk.lastActivityAt)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-muted-foreground py-6 text-center text-sm">
                  Nenhuma conta ativa exige atenção agora.
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
