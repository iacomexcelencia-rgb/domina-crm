'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import type {
  LeadIntakeClassification,
  LeadIntakeQueueResponse,
} from '@/lib/lead-intake/types';

interface LeadIntakePanelProps {
  limit?: number;
  onQueueChanged?: () => void;
}

export function LeadIntakePanel({
  limit = 25,
  onQueueChanged,
}: LeadIntakePanelProps) {
  const [data, setData] = useState<LeadIntakeQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pipelineByItem, setPipelineByItem] = useState<Record<string, string>>(
    {}
  );
  const [bulkPipelineId, setBulkPipelineId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/lead-intake?limit=${limit}`, {
        cache: 'no-store',
      });
      const payload = (await response.json()) as LeadIntakeQueueResponse & {
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || 'Falha ao carregar');
      setData(payload);
      setSelected(new Set());
      setPipelineByItem({});
    } catch (error) {
      console.error('[lead-intake] queue failed:', error);
      toast.error('Não foi possível carregar os novos leads.');
    } finally {
      setLoading(false);
    }
  }, [limit]);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleIds = useMemo(
    () => data?.items.map((item) => item.id) ?? [],
    [data]
  );
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  async function classify(items: LeadIntakeClassification[]) {
    if (items.length === 0) return;
    setSubmitting(true);
    try {
      const response = await fetch('/api/lead-intake', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || 'Não foi possível classificar');
      }
      toast.success(
        items.length === 1
          ? 'Oportunidade criada no funil.'
          : `${items.length} oportunidades criadas no funil.`
      );
      await load();
      onQueueChanged?.();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível classificar os leads.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="text-muted-foreground flex min-h-40 items-center justify-center">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Carregando novos leads...
      </div>
    );
  }

  if (!data || data.items.length === 0) {
    return (
      <div className="border-border rounded-xl border border-dashed px-5 py-10 text-center">
        <p className="font-medium">Nenhum lead aguardando classificação</p>
        <p className="text-muted-foreground mt-1 text-sm">
          Novas conversas aparecerão aqui quando houver mais de um funil ativo.
        </p>
      </div>
    );
  }

  if (data.pipelines.length === 0) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-5 py-6">
        <p className="font-medium">Crie seu primeiro funil</p>
        <p className="text-muted-foreground mt-1 text-sm">
          Os leads estão preservados, mas precisam de um funil ativo para serem
          classificados.
        </p>
        <Button className="mt-4" render={<Link href="/pipelines" />}>
          Criar funil
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="border-border bg-muted/30 flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={allVisibleSelected}
            onChange={(event) =>
              setSelected(
                event.target.checked ? new Set(visibleIds) : new Set()
              )
            }
          />
          Selecionar todos desta página
        </label>
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:justify-end">
          <PipelineSelect
            value={bulkPipelineId}
            onChange={setBulkPipelineId}
            pipelines={data.pipelines}
            label="Funil para o lote"
          />
          <Button
            disabled={submitting || selected.size === 0 || !bulkPipelineId}
            onClick={() =>
              void classify(
                [...selected].map((queueId) => ({
                  queueId,
                  pipelineId: bulkPipelineId,
                }))
              )
            }
          >
            Enviar {selected.size || ''} ao funil
          </Button>
        </div>
      </div>

      <div className="divide-border border-border divide-y overflow-hidden rounded-xl border">
        {data.items.map((item) => {
          const pipelineId = pipelineByItem[item.id] ?? '';
          return (
            <div
              key={item.id}
              className="bg-card grid gap-3 p-4 lg:grid-cols-[auto_minmax(0,1fr)_220px_auto] lg:items-center"
            >
              <input
                type="checkbox"
                className="accent-primary size-4"
                aria-label={`Selecionar ${item.contact.name || item.contact.phone || 'lead'}`}
                checked={selected.has(item.id)}
                onChange={(event) => {
                  setSelected((current) => {
                    const next = new Set(current);
                    if (event.target.checked) next.add(item.id);
                    else next.delete(item.id);
                    return next;
                  });
                }}
              />
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {item.contact.name || 'Contato sem nome'}
                </p>
                <p className="text-muted-foreground text-xs">
                  {item.contact.phone || 'Telefone não informado'} ·{' '}
                  {formatDate(item.latestMessageAt)}
                </p>
                <p className="text-muted-foreground mt-2 line-clamp-2 text-sm">
                  {item.latestMessageText || 'Mensagem sem texto'}
                </p>
              </div>
              <PipelineSelect
                value={pipelineId}
                onChange={(value) =>
                  setPipelineByItem((current) => ({
                    ...current,
                    [item.id]: value,
                  }))
                }
                pipelines={data.pipelines}
                label="Escolha o funil"
              />
              <Button
                variant="outline"
                disabled={submitting || !pipelineId}
                onClick={() =>
                  void classify([{ queueId: item.id, pipelineId }])
                }
              >
                Confirmar
              </Button>
            </div>
          );
        })}
      </div>

      {data.total > data.items.length && (
        <p className="text-muted-foreground text-sm">
          Exibindo {data.items.length} de {data.total} leads pendentes.
        </p>
      )}
    </div>
  );
}

function PipelineSelect({
  value,
  onChange,
  pipelines,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  pipelines: LeadIntakeQueueResponse['pipelines'];
  label: string;
}) {
  return (
    <select
      aria-label={label}
      className="border-input bg-background focus:border-ring focus:ring-ring/30 h-8 min-w-44 rounded-lg border px-2.5 text-sm outline-none focus:ring-2"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{label}</option>
      {pipelines.map((pipeline) => (
        <option key={pipeline.id} value={pipeline.id}>
          {pipeline.name}
        </option>
      ))}
    </select>
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value));
}
