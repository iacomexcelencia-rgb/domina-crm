'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  OPERATION_TIME_ZONE,
  operationMetrics,
  type OperationCompany,
  type OperationMetric,
  type OperationMetricDetails,
  type OperationTarget,
} from '@/lib/platform/operation-360';

const dateTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: OPERATION_TIME_ZONE,
  dateStyle: 'short',
  timeStyle: 'short',
});
const number = new Intl.NumberFormat('pt-BR');
const actionLabels: Record<OperationTarget['kind'], string> = {
  contact: 'Abrir contato',
  conversation: 'Abrir conversa',
  deal: 'Abrir oportunidade',
  scheduled: 'Ver envios',
  whatsapp: 'Ver WhatsApp',
};

type RecordRow = OperationMetricDetails['records'][number];

interface Props {
  metric: OperationMetric;
  asOf: string;
  companies: OperationCompany[];
  initialCompany: string;
  opening: string | null;
  onOpenRecord: (
    companyId: string,
    itemId: string,
    target: OperationTarget
  ) => void;
}

export function Operation360MetricDialog({
  metric,
  asOf,
  companies,
  initialCompany,
  opening,
  onOpenRecord,
}: Props) {
  const { label, description, timeLabel } = operationMetrics[metric];
  const [companyId, setCompanyId] = useState(initialCompany);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    request: string;
    details?: OperationMetricDetails;
    error?: string;
  }>();
  const scope = companyId
    ? companies.filter((company) => company.id === companyId)
    : companies;
  const expected = scope.reduce(
    (sum, company) => sum + (company.summary?.[metric] ?? 0),
    0
  );
  const params = new URLSearchParams({ metric, asOf, page: String(page) });
  for (const company of scope) params.append('company', company.id);
  const query = params.toString();
  const request = `${query}:${retry}`;

  useEffect(() => {
    if (!companies.length) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/platform/operation-360?${query}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(
            response.status === 400 || response.status === 404
              ? data.error
              : 'Não foi possível carregar os registros.'
          );
        }
        if (!controller.signal.aborted) setResult({ request, details: data });
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({
            request,
            error:
              error instanceof Error
                ? error.message
                : 'Não foi possível carregar os registros.',
          });
        }
      }
    })();
    return () => controller.abort();
  }, [query, request, companies.length]);

  const current = result?.request === request ? result : undefined;
  const details = current?.details;
  const loading = companies.length > 0 && !current;
  const pages = details
    ? Math.max(1, Math.ceil(details.total / details.pageSize))
    : page;

  return (
    <DialogContent
      showCloseButton={false}
      className="flex max-h-[85dvh] flex-col gap-4 sm:max-w-3xl"
    >
      <DialogHeader className="shrink-0 pr-10">
        <DialogTitle className="text-xl">{label}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <DialogClose
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Fechar detalhes"
              className="absolute top-3 right-3"
            />
          }
        >
          <X aria-hidden="true" />
        </DialogClose>
      </DialogHeader>

      {companies.length > 0 && (
        <div className="border-border flex shrink-0 flex-wrap items-end justify-between gap-3 border-b pb-3">
          <label className="text-muted-foreground grid gap-1 text-xs">
            Empresa
            <select
              className="border-border bg-background text-foreground min-h-9 rounded-md border px-2 text-sm"
              value={companyId}
              onChange={(event) => {
                setCompanyId(event.target.value);
                setPage(1);
              }}
            >
              <option value="">Todas as empresas</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>
                  {company.name}
                </option>
              ))}
            </select>
          </label>
          <div className="text-muted-foreground space-y-1 text-xs sm:text-right">
            <p>
              <strong className="text-foreground">
                {number.format(details?.total ?? expected)}
              </strong>{' '}
              registros
            </p>
            <p>
              {details && `${dateTime.format(new Date(details.startOfDay))} a `}{' '}
              {dateTime.format(new Date(asOf))}
            </p>
          </div>
        </div>
      )}

      <div className="min-h-0 overflow-y-auto" aria-busy={loading}>
        {!companies.length && (
          <p className="text-muted-foreground py-4">
            Nenhuma empresa com dados no resumo.
          </p>
        )}
        {loading && (
          <p role="status" className="text-muted-foreground py-4">
            Carregando registros…
          </p>
        )}
        {current?.error && (
          <div className="space-y-2 py-4">
            <p role="alert" className="text-destructive">
              {current.error}
            </p>
            <Button
              variant="outline"
              onClick={() => setRetry((value) => value + 1)}
            >
              Tentar novamente
            </Button>
          </div>
        )}
        {details && details.total !== expected && (
          <p
            role="status"
            className="bg-muted text-muted-foreground rounded-md p-2 text-xs"
          >
            O resumo mostrava {number.format(expected)} registros. Os dados
            mudaram desde a atualização.
          </p>
        )}
        {details && !details.records.length && (
          <p className="text-muted-foreground py-4">
            {details.total
              ? 'Esta página não tem mais registros. Volte à página anterior.'
              : 'Nenhum registro neste período.'}
          </p>
        )}
        {details?.records.length ? (
          <ul className="divide-border divide-y">
            {details.records.map((record) => (
              <MetricRecord
                key={record.id}
                record={record}
                timeLabel={timeLabel}
                opening={opening}
                onOpenRecord={onOpenRecord}
              />
            ))}
          </ul>
        ) : null}
      </div>
      {(page > 1 || pages > 1) && (
        <nav
          aria-label="Páginas de registros"
          className="border-border flex shrink-0 items-center justify-between gap-2 border-t pt-3"
        >
          <Button
            variant="outline"
            disabled={loading || page === 1}
            onClick={() => setPage((value) => value - 1)}
          >
            <ChevronLeft /> Anterior
          </Button>
          <span className="text-muted-foreground text-xs">
            Página {page} de {Math.max(page, pages)}
          </span>
          <Button
            variant="outline"
            disabled={loading || page >= pages}
            onClick={() => setPage((value) => value + 1)}
          >
            Próxima <ChevronRight />
          </Button>
        </nav>
      )}
    </DialogContent>
  );
}

function MetricRecord({
  record,
  timeLabel,
  opening,
  onOpenRecord,
}: Pick<Props, 'opening' | 'onOpenRecord'> & {
  record: RecordRow;
  timeLabel: string;
}) {
  return (
    <li className="grid gap-3 px-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold break-words">{record.title}</p>
          <Badge variant="outline">{record.companyName}</Badge>
        </div>
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground text-xs">{timeLabel}</dt>
            <dd>
              <time dateTime={record.at}>
                {dateTime.format(new Date(record.at))}
              </time>
            </dd>
          </div>
          {record.fields.map((field) => (
            <div key={field.label}>
              <dt className="text-muted-foreground text-xs">{field.label}</dt>
              <dd className="break-words">
                {field.date ? (
                  <time dateTime={field.value}>
                    {dateTime.format(new Date(field.value))}
                  </time>
                ) : (
                  field.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <Button
        className="self-start justify-self-start sm:justify-self-end"
        variant="outline"
        size="sm"
        disabled={Boolean(opening)}
        onClick={() => onOpenRecord(record.companyId, record.id, record.target)}
      >
        {opening === record.id ? 'Abrindo…' : actionLabels[record.target.kind]}
        <ArrowUpRight aria-hidden="true" />
      </Button>
    </li>
  );
}
