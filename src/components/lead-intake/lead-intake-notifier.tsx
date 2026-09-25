'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Inbox } from 'lucide-react';

import { LeadIntakePanel } from '@/components/lead-intake/lead-intake-panel';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import { shouldAutoOpenLeadIntake } from '@/lib/lead-intake/notifier';
import type { LeadIntakeQueueResponse } from '@/lib/lead-intake/types';

const QUEUE_POLL_INTERVAL_MS = 20_000;

export function LeadIntakeNotifier() {
  const pathname = usePathname();
  const { canSendMessages, profileLoading } = useAuth();
  const [summary, setSummary] = useState<LeadIntakeQueueResponse | null>(null);
  const [open, setOpen] = useState(false);
  const previousTotalRef = useRef<number | null>(null);

  const loadSummary = useCallback(
    async (allowAutoOpen = true) => {
      if (profileLoading || !canSendMessages) return;

      try {
        const response = await fetch('/api/lead-intake?limit=10', {
          cache: 'no-store',
        });
        if (!response.ok) return;

        const next = (await response.json()) as LeadIntakeQueueResponse;
        const previousTotal = previousTotalRef.current;
        previousTotalRef.current = next.total;
        setSummary(next);

        if (
          allowAutoOpen &&
          shouldAutoOpenLeadIntake({
            currentTotal: next.total,
            previousTotal,
            pipelineCount: next.pipelines.length,
            isQueuePage: pathname === '/lead-intake',
          })
        ) {
          setOpen(true);
        }
      } catch (error) {
        console.error('[lead-intake] notifier failed:', error);
      }
    },
    [canSendMessages, pathname, profileLoading]
  );

  useEffect(() => {
    if (profileLoading || !canSendMessages) return;

    const initialLoadId = window.setTimeout(() => void loadSummary(), 0);
    const intervalId = window.setInterval(
      () => void loadSummary(),
      QUEUE_POLL_INTERVAL_MS
    );
    const handleFocus = () => void loadSummary();
    window.addEventListener('focus', handleFocus);

    return () => {
      window.clearTimeout(initialLoadId);
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
    };
  }, [canSendMessages, loadSummary, profileLoading]);

  if (!canSendMessages || !summary || summary.total === 0) return null;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-9 gap-2 px-2.5"
        onClick={() => setOpen(true)}
        aria-label={`${summary.total} ${summary.total === 1 ? 'novo lead aguardando funil' : 'novos leads aguardando funil'}`}
      >
        <Inbox className="size-4" />
        <span className="hidden text-xs font-medium md:inline">
          Novos leads
        </span>
        <span className="bg-primary text-primary-foreground min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] leading-none font-semibold">
          {summary.total > 99 ? '99+' : summary.total}
        </span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>Novos contatos aguardando um funil</DialogTitle>
            <DialogDescription>
              Selecione o destino de cada contato ou envie vários de uma vez. A
              oportunidade será criada automaticamente na etapa Novo Lead ou na
              primeira coluna do funil.
            </DialogDescription>
          </DialogHeader>
          <LeadIntakePanel
            limit={50}
            onQueueChanged={() => void loadSummary(false)}
          />
          <DialogFooter>
            <Button variant="outline" render={<Link href="/lead-intake" />}>
              Abrir fila completa
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
