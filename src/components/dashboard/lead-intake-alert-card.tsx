'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Inbox, Loader2 } from 'lucide-react';

import { LeadIntakePanel } from '@/components/lead-intake/lead-intake-panel';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { LeadIntakeQueueResponse } from '@/lib/lead-intake/types';

export function LeadIntakeAlertCard() {
  const [summary, setSummary] = useState<LeadIntakeQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);

  const loadSummary = useCallback(async () => {
    try {
      const response = await fetch('/api/lead-intake?limit=1', {
        cache: 'no-store',
      });
      if (!response.ok) return;
      setSummary((await response.json()) as LeadIntakeQueueResponse);
    } catch (error) {
      console.error('[lead-intake] dashboard summary failed:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  if (loading) {
    return (
      <Card>
        <CardContent className="text-muted-foreground flex items-center">
          <Loader2 className="mr-2 size-4 animate-spin" />
          Verificando novos leads...
        </CardContent>
      </Card>
    );
  }

  if (!summary || summary.total === 0) return null;

  const oldest = summary.items[0];

  return (
    <>
      <Card className="border-primary/20 bg-primary/5 ring-primary/20">
        <CardHeader>
          <div className="bg-primary/10 text-primary mb-2 flex size-9 items-center justify-center rounded-lg">
            <Inbox className="size-5" />
          </div>
          <CardTitle>Novos leads aguardando classificação</CardTitle>
          <CardDescription>
            {summary.total}{' '}
            {summary.total === 1 ? 'lead precisa' : 'leads precisam'} de um
            funil
            {oldest
              ? ` · mais antigo desde ${formatOldest(oldest.createdAt)}`
              : ''}
          </CardDescription>
          <CardAction>
            <Button onClick={() => setOpen(true)}>
              Classificar
              <ArrowRight />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <button
            type="button"
            className="text-primary text-sm font-medium hover:underline"
            onClick={() => setOpen(true)}
          >
            Revisar fila agora
          </button>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Classificar novos leads</DialogTitle>
            <DialogDescription>
              Escolha o funil correto para cada conversa ou classifique vários
              leads de uma vez.
            </DialogDescription>
          </DialogHeader>
          <LeadIntakePanel limit={10} onQueueChanged={loadSummary} />
          <DialogFooter>
            <Button variant="outline" render={<Link href="/lead-intake" />}>
              Ver todos
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function formatOldest(value: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value));
}
