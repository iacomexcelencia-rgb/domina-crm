'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Activity, ArrowLeft, ArrowUpRight, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogTrigger } from '@/components/ui/dialog';
import { Operation360MetricDialog } from '@/components/platform/operation-360-metric-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/hooks/use-auth';
import { MAIN_OWNER_ID } from '@/lib/auth/company-context';
import { navigateToCompany } from '@/lib/auth/company-navigation';
import {
  CONVERSATION_LOOKBACK_DAYS,
  OPERATION_TIME_ZONE,
  operationMetricKeys,
  operationMetrics,
  operationSignalLabels,
  operationTargetPath,
  prioritizedOperationQueue,
  type OperationMetric,
  type OperationSignal,
  type OperationSnapshot,
  type OperationTarget,
} from '@/lib/platform/operation-360';

const dateTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: OPERATION_TIME_ZONE,
  dateStyle: 'short',
  timeStyle: 'short',
});
const numberFormat = new Intl.NumberFormat('pt-BR');
const targetLabels: Record<OperationTarget['kind'], string> = {
  contact: 'Abrir contato',
  conversation: 'Abrir conversa',
  deal: 'Abrir oportunidade',
  whatsapp: 'Ver WhatsApp',
  scheduled: 'Ver envios',
};

export function Operation360Workspace() {
  const { user, accountId, profileLoading, isPlatformAdmin } = useAuth();
  const allowed = isPlatformAdmin && user?.id === MAIN_OWNER_ID;
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{
    revision: number;
    snapshot?: OperationSnapshot;
    error?: string;
  }>();
  const [selectedCompany, setSelectedCompany] = useState('');
  const [selectedSignal, setSelectedSignal] = useState<OperationSignal | ''>(
    ''
  );
  const [opening, setOpening] = useState<string | null>(null);
  const [metricDetail, setMetricDetail] = useState<{
    metric: OperationMetric;
    companyId: string;
  } | null>(null);

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/platform/operation-360', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const snapshot: OperationSnapshot = await response.json();
        if (!controller.signal.aborted) setLoaded({ revision, snapshot });
      } catch {
        if (!controller.signal.aborted) {
          setLoaded({
            revision,
            error: 'Não foi possível carregar a Central. Tente atualizar.',
          });
        }
      }
    })();
    return () => controller.abort();
  }, [allowed, revision]);

  async function openItem(
    companyId: string,
    itemId: string,
    target: OperationTarget
  ) {
    if (!accountId || opening) return;
    setOpening(itemId);
    try {
      await navigateToCompany(
        accountId,
        companyId,
        operationTargetPath(target)
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível abrir o registro.'
      );
      setOpening(null);
    }
  }

  if (profileLoading)
    return (
      <p role="status" className="text-muted-foreground py-8">
        Carregando…
      </p>
    );
  if (!allowed)
    return (
      <p className="text-muted-foreground py-8">
        Acesso restrito ao administrador global.
      </p>
    );

  const isRefreshing = loaded?.revision !== revision;
  const snapshot = loaded?.snapshot;
  const companies = snapshot?.companies ?? [];
  const included = companies.filter((company) => company.summary !== null);
  const queue = prioritizedOperationQueue(companies).filter(
    (item) =>
      (!selectedCompany || item.companyId === selectedCompany) &&
      (!selectedSignal || item.kind === selectedSignal)
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <Link
            href="/admin"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm"
          >
            <ArrowLeft className="size-4" /> Admin Global
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Activity className="text-primary size-6" />
            Central da Operação 360
          </h1>
          {snapshot && (
            <p className="text-muted-foreground text-sm">
              Atualizado em {dateTime.format(new Date(snapshot.asOf))}
            </p>
          )}
        </div>
        <Button
          variant="outline"
          disabled={isRefreshing}
          onClick={() => setRevision((value) => value + 1)}
        >
          <RefreshCw className={isRefreshing ? 'animate-spin' : undefined} />
          Atualizar
        </Button>
      </header>

      {isRefreshing && (
        <p role="status" className="text-muted-foreground text-sm">
          Buscando dados da operação…
        </p>
      )}
      {loaded?.error && !isRefreshing && (
        <p role="alert" className="text-destructive text-sm">
          {loaded.error}
        </p>
      )}

      {snapshot && (
        <>
          <section aria-labelledby="operation-summary" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="operation-summary" className="text-lg font-semibold">
                Resumo de hoje
              </h2>
              <Badge variant="secondary">
                {included.length} de {companies.length} empresas com dados
              </Badge>
            </div>
            <Dialog
              open={metricDetail !== null}
              onOpenChange={(open) => {
                if (!open) setMetricDetail(null);
              }}
            >
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                {operationMetricKeys.map((key) => (
                  <Card key={key} className="group/metric p-0">
                    <DialogTrigger
                      onClick={() =>
                        setMetricDetail({ metric: key, companyId: '' })
                      }
                      className="hover:bg-primary/5 focus-visible:ring-ring flex h-full min-h-28 w-full cursor-pointer flex-col items-start gap-1 rounded-xl p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                    >
                      <span className="text-muted-foreground text-xs font-medium">
                        {operationMetrics[key].label}
                      </span>
                      <span className="text-2xl font-semibold tabular-nums">
                        {included.length
                          ? numberFormat.format(
                              included.reduce(
                                (sum, company) =>
                                  sum + (company.summary?.[key] ?? 0),
                                0
                              )
                            )
                          : '—'}
                      </span>
                      <span className="text-primary mt-auto inline-flex items-center gap-1 pt-1 text-xs font-medium">
                        Ver detalhes{' '}
                        <ArrowUpRight className="size-3" aria-hidden="true" />
                      </span>
                    </DialogTrigger>
                  </Card>
                ))}
              </div>
              {companies.length > 0 && (
                <Card>
                  <CardContent className="p-0">
                    <Table aria-label="Resumo diário por empresa">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Empresa</TableHead>
                          {operationMetricKeys.map((key) => (
                            <TableHead key={key} className="text-right">
                              {operationMetrics[key].label}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {companies.map((company) => (
                          <TableRow key={company.id}>
                            <TableCell>
                              <div className="font-medium">{company.name}</div>
                              {company.operation &&
                                company.operation !== company.name && (
                                  <div className="text-muted-foreground text-xs">
                                    {company.operation}
                                  </div>
                                )}
                            </TableCell>
                            {company.summary ? (
                              operationMetricKeys.map((key) => (
                                <TableCell key={key} className="p-0 text-right">
                                  <DialogTrigger
                                    onClick={() =>
                                      setMetricDetail({
                                        metric: key,
                                        companyId: company.id,
                                      })
                                    }
                                    aria-label={`${operationMetrics[key].label} · ${company.name}: ${company.summary?.[key] ?? 0}. Ver detalhes`}
                                    className="hover:bg-primary/5 hover:text-primary focus-visible:ring-ring min-h-10 w-full cursor-pointer px-2 text-right tabular-nums underline decoration-dotted underline-offset-4 transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                                  >
                                    {numberFormat.format(
                                      company.summary?.[key] ?? 0
                                    )}
                                  </DialogTrigger>
                                </TableCell>
                              ))
                            ) : (
                              <TableCell
                                colSpan={operationMetricKeys.length}
                                className="text-right"
                              >
                                Dados indisponíveis
                              </TableCell>
                            )}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              )}
              {metricDetail && (
                <Operation360MetricDialog
                  key={`${metricDetail.metric}:${metricDetail.companyId}:${snapshot.asOf}`}
                  metric={metricDetail.metric}
                  initialCompany={metricDetail.companyId}
                  asOf={snapshot.asOf}
                  companies={included}
                  opening={opening}
                  onOpenRecord={(companyId, id, target) => {
                    void openItem(companyId, id, target);
                  }}
                />
              )}
            </Dialog>
          </section>

          <Card>
            <CardHeader className="gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>Fila de atenção</CardTitle>
                <Badge variant="secondary">
                  {queue.length} {queue.length === 1 ? 'item' : 'itens'}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Filtrar fila por empresa"
                  className="border-border bg-background min-h-8 rounded-md border px-2 text-sm"
                  value={selectedCompany}
                  onChange={(event) => setSelectedCompany(event.target.value)}
                >
                  <option value="">Todas as empresas</option>
                  {companies.map((company) => (
                    <option key={company.id} value={company.id}>
                      {company.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filtrar fila por tipo"
                  className="border-border bg-background min-h-8 rounded-md border px-2 text-sm"
                  value={selectedSignal}
                  onChange={(event) =>
                    setSelectedSignal(
                      event.target.value as OperationSignal | ''
                    )
                  }
                >
                  <option value="">Todos os tipos</option>
                  {Object.entries(operationSignalLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-muted-foreground text-xs">
                A fila considera conversas dos últimos{' '}
                {CONVERSATION_LOOKBACK_DAYS} dias.
                {companies.some((company) => company.limited) &&
                  ' A lista foi limitada aos itens mais antigos de cada tipo nas empresas com maior volume.'}
              </p>
              {queue.length === 0 ? (
                <p className="text-muted-foreground py-6 text-sm">
                  {included.length
                    ? 'Nenhum item com esses filtros nas empresas consultadas.'
                    : 'Nenhuma empresa com dados disponíveis.'}
                </p>
              ) : (
                <ol className="divide-border divide-y">
                  {queue.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-muted-foreground text-xs font-medium">
                            {item.companyName}
                          </span>
                          <Badge
                            variant={
                              item.kind === 'whatsapp' ||
                              item.kind === 'scheduled_failure'
                                ? 'destructive'
                                : 'outline'
                            }
                          >
                            {operationSignalLabels[item.kind]}
                          </Badge>
                        </div>
                        <p className="font-medium break-words">{item.title}</p>
                        <p className="text-muted-foreground text-xs">
                          {item.reason}
                        </p>
                        <time
                          className="text-muted-foreground text-xs"
                          dateTime={item.since}
                        >
                          {dateTime.format(new Date(item.since))}
                        </time>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={Boolean(opening) || !accountId}
                        onClick={() =>
                          void openItem(item.companyId, item.id, item.target)
                        }
                      >
                        {opening === item.id
                          ? 'Abrindo…'
                          : targetLabels[item.target.kind]}
                        <ArrowUpRight aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
