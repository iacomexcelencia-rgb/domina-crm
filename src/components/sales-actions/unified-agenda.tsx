'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { format, isBefore, parseISO, startOfDay } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  CircleDot,
  Clock3,
  ListTodo,
  Loader2,
  Plus,
  UserRoundX,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { toast } from 'sonner';

import { AppointmentsCalendar } from '@/components/appointments/appointments-calendar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import type {
  SalesTask,
  SalesTaskPriority,
  SalesWorkQueueItem,
} from '@/types';

type AgendaMode = 'calendar' | 'queue';

const REASON_META = {
  unassigned: {
    label: 'Sem responsável',
    icon: UserRoundX,
    tone: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  },
  no_next_action: {
    label: 'Sem próxima ação',
    icon: CircleDot,
    tone: 'border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300',
  },
  overdue: {
    label: 'Follow-up vencido',
    icon: AlertTriangle,
    tone: 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
  },
  stalled: {
    label: 'Negócio parado',
    icon: Clock3,
    tone: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  planned: {
    label: 'Planejado',
    icon: CheckCircle2,
    tone: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
} as const;

const PRIORITY_LABEL: Record<SalesTaskPriority, string> = {
  low: 'Baixa',
  normal: 'Normal',
  high: 'Alta',
  urgent: 'Urgente',
};

function toLocalInput(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function tomorrowAtNine(): string {
  const value = new Date();
  value.setDate(value.getDate() + 1);
  value.setHours(9, 0, 0, 0);
  return toLocalInput(value);
}

function formatDue(value: string | null | undefined): string {
  if (!value) return 'Sem prazo';
  return format(parseISO(value), "dd MMM 'às' HH:mm", { locale: ptBR });
}

export function UnifiedAgenda() {
  const { hasAdvancedFeature, profileLoading } = useAuth();
  const hasSalesActions = hasAdvancedFeature('sales_actions');
  const [mode, setMode] = useState<AgendaMode>('calendar');

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('view') === 'queue') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMode('queue');
    }
  }, []);

  if (profileLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="text-primary h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (!hasSalesActions) return <AppointmentsCalendar />;

  return (
    <div className="space-y-5">
      <div className="bg-muted/50 inline-flex rounded-xl border p-1">
        <button
          type="button"
          onClick={() => setMode('calendar')}
          className={cn(
            'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition',
            mode === 'calendar'
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <CalendarDays className="h-4 w-4" />
          Agenda
        </button>
        <button
          type="button"
          onClick={() => setMode('queue')}
          className={cn(
            'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition',
            mode === 'queue'
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <ListTodo className="h-4 w-4" />
          Fila comercial
        </button>
      </div>

      {mode === 'calendar' ? <AppointmentsCalendar /> : <SalesWorkQueue />}
    </div>
  );
}

function SalesWorkQueue() {
  const { profile } = useAuth();
  const [queue, setQueue] = useState<SalesWorkQueueItem[]>([]);
  const [tasks, setTasks] = useState<SalesTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedDeal, setSelectedDeal] =
    useState<SalesWorkQueueItem | null>(null);
  const [showTaskDialog, setShowTaskDialog] = useState(false);
  const [title, setTitle] = useState('Fazer follow-up');
  const [priority, setPriority] = useState<SalesTaskPriority>('normal');
  const [dueAt, setDueAt] = useState(tomorrowAtNine);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [queueResponse, tasksResponse, inProgressResponse] = await Promise.all([
        fetch('/api/sales/work-queue', { cache: 'no-store' }),
        fetch('/api/sales/tasks?status=open', { cache: 'no-store' }),
        fetch('/api/sales/tasks?status=in_progress', { cache: 'no-store' }),
      ]);
      if (!queueResponse.ok || !tasksResponse.ok || !inProgressResponse.ok) {
        throw new Error('Não foi possível carregar a fila comercial.');
      }
      const [queueBody, tasksBody, inProgressBody] = await Promise.all([
        queueResponse.json(),
        tasksResponse.json(),
        inProgressResponse.json(),
      ]);
      setQueue(queueBody.queue ?? []);
      setTasks([...(tasksBody.tasks ?? []), ...(inProgressBody.tasks ?? [])]);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao carregar a fila.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const metrics = useMemo(() => {
    const today = startOfDay(new Date());
    return {
      overdue: queue.filter((item) => item.is_overdue).length,
      stalled: queue.filter((item) => item.is_stalled).length,
      unassigned: queue.filter((item) => item.is_unassigned).length,
      dueToday: tasks.filter(
        (task) =>
          task.due_at &&
          !isBefore(parseISO(task.due_at), today) &&
          isBefore(parseISO(task.due_at), new Date(today.getTime() + 86_400_000))
      ).length,
    };
  }, [queue, tasks]);
  const queueTaskIds = useMemo(
    () => new Set(queue.flatMap((item) => (item.task_id ? [item.task_id] : []))),
    [queue]
  );
  const standaloneTasks = useMemo(
    () => tasks.filter((task) => !queueTaskIds.has(task.id)),
    [queueTaskIds, tasks]
  );
  const metricCards: Array<{
    label: string;
    value: number;
    icon: LucideIcon;
  }> = [
    { label: 'Vencidos', value: metrics.overdue, icon: AlertTriangle },
    { label: 'Parados', value: metrics.stalled, icon: Clock3 },
    { label: 'Sem responsável', value: metrics.unassigned, icon: UserRoundX },
    { label: 'Para hoje', value: metrics.dueToday, icon: ListTodo },
  ];

  function openCreate(item?: SalesWorkQueueItem) {
    setSelectedDeal(item ?? null);
    setTitle(item ? `Fazer follow-up: ${item.deal_title}` : 'Nova tarefa');
    setPriority(item?.queue_reason === 'overdue' ? 'high' : 'normal');
    setDueAt(tomorrowAtNine());
    setShowTaskDialog(true);
  }

  async function createTask() {
    if (!title.trim()) return;
    setSaving(true);
    const response = await fetch('/api/sales/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: title.trim(),
        task_type: 'follow_up',
        priority,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        deal_id: selectedDeal?.deal_id ?? null,
        contact_id: selectedDeal?.contact_id ?? null,
        conversation_id: selectedDeal?.conversation_id ?? null,
        assigned_to: selectedDeal?.assigned_to ?? profile?.id ?? null,
        is_primary: Boolean(selectedDeal?.deal_id),
      }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) {
      toast.error(body.error ?? 'Não foi possível criar a tarefa.');
      return;
    }
    toast.success('Próxima ação criada.');
    setShowTaskDialog(false);
    await load();
  }

  async function completeTask(taskId: string) {
    const response = await fetch(`/api/sales/tasks/${taskId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      toast.error(body.error ?? 'Não foi possível concluir a tarefa.');
      return;
    }
    toast.success('Tarefa concluída.');
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-primary text-xs font-semibold tracking-[0.2em] uppercase">
            DOMINA Avançado
          </p>
          <h1 className="text-foreground text-2xl font-bold">Fila comercial</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            O que precisa de atenção hoje, em uma única visão.
          </p>
        </div>
        <Button onClick={() => openCreate()}>
          <Plus className="mr-2 h-4 w-4" />
          Nova tarefa
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metricCards.map(({ label, value, icon: Icon }) => (
          <div key={label} className="bg-card rounded-xl border p-4">
            <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium uppercase">
              <Icon className="h-4 w-4" />
              {label}
            </div>
            <p className="mt-2 text-2xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      {loading ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="text-primary h-6 w-6 animate-spin" />
        </div>
      ) : queue.length === 0 ? (
        <div className="bg-card rounded-2xl border border-dashed p-10 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
          <h2 className="mt-3 font-semibold">Fila em dia</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Nenhum negócio aberto está esquecido.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {queue.map((item) => {
            const meta = REASON_META[item.queue_reason];
            const Icon = meta.icon;
            return (
              <article
                key={item.deal_id}
                className="bg-card flex flex-col gap-4 rounded-2xl border p-4 lg:flex-row lg:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-semibold',
                        meta.tone
                      )}
                    >
                      <Icon className="h-3 w-3" />
                      {meta.label}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      Score {item.score} · Probabilidade {item.win_probability}%
                    </span>
                  </div>
                  <h3 className="mt-2 truncate font-semibold">{item.deal_title}</h3>
                  <p className="text-muted-foreground mt-1 text-sm">
                    {item.task_title || 'Defina a próxima ação principal'} ·{' '}
                    {formatDue(item.due_at)}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {item.task_id ? (
                    <Button
                      variant="outline"
                      onClick={() => completeTask(item.task_id!)}
                    >
                      <Check className="mr-2 h-4 w-4" />
                      Concluir
                    </Button>
                  ) : (
                    <Button onClick={() => openCreate(item)}>
                      Criar próxima ação
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {standaloneTasks.length > 0 ? (
        <section className="space-y-3">
          <div>
            <h2 className="font-semibold">Outras tarefas comerciais</h2>
            <p className="text-muted-foreground text-sm">
              Tarefas abertas que não estão representadas por um negócio na
              fila acima.
            </p>
          </div>
          {standaloneTasks.map((task) => (
            <article
              key={task.id}
              className="bg-card flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground text-xs font-medium uppercase">
                    {PRIORITY_LABEL[task.priority]}
                  </span>
                  {task.contact?.name ? (
                    <span className="text-muted-foreground text-xs">
                      {task.contact.name}
                    </span>
                  ) : null}
                </div>
                <h3 className="mt-1 truncate font-semibold">{task.title}</h3>
                <p className="text-muted-foreground mt-1 text-sm">
                  {formatDue(task.due_at)}
                </p>
              </div>
              <Button variant="outline" onClick={() => completeTask(task.id)}>
                <Check className="mr-2 h-4 w-4" />
                Concluir
              </Button>
            </article>
          ))}
        </section>
      ) : null}

      <Dialog open={showTaskDialog} onOpenChange={setShowTaskDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nova próxima ação</DialogTitle>
            <DialogDescription>
              {selectedDeal
                ? `Vinculada ao negócio “${selectedDeal.deal_title}”.`
                : 'Crie uma tarefa comercial para sua fila.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="sales-task-title">Título</Label>
              <Input
                id="sales-task-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="sales-task-due">Prazo</Label>
                <Input
                  id="sales-task-due"
                  type="datetime-local"
                  value={dueAt}
                  onChange={(event) => setDueAt(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sales-task-priority">Prioridade</Label>
                <select
                  id="sales-task-priority"
                  value={priority}
                  onChange={(event) =>
                    setPriority(event.target.value as SalesTaskPriority)
                  }
                  className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                >
                  {Object.entries(PRIORITY_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowTaskDialog(false)}>
              Cancelar
            </Button>
            <Button disabled={saving || !title.trim()} onClick={createTask}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Criar tarefa
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
