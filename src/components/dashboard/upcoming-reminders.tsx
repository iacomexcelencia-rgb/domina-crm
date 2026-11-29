'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Cake,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ListTodo,
  Loader2,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import { isAppointmentOverdue } from '@/lib/appointments/calendar';
import { getUpcomingBirthdays } from '@/lib/contacts/birthday';
import type { ContactAppointment, SalesTask } from '@/types';

type Kind = 'appointment' | 'birthday' | 'task';
type Filter = 'all' | Kind;
type Reminder = {
  id: string;
  kind: Kind;
  title: string;
  detail: string;
  date: Date | null;
  href: string;
  overdue: boolean;
};
type BirthdayRow = {
  id: string;
  name: string | null;
  phone: string;
  birthday_day: number;
  birthday_month: number;
  birthday_year: number | null;
};
type ContactRow = { id: string; name: string | null; phone: string };
type AppointmentRow = Pick<
  ContactAppointment,
  'id' | 'contact_id' | 'title' | 'scheduled_at' | 'status'
>;
const labels: Record<Kind, string> = {
  appointment: 'Compromisso',
  birthday: 'Aniversário',
  task: 'Tarefa',
};
const PAGE_SIZE = 500;
const CONTACT_BATCH_SIZE = 100;

function dateLabel(
  date: Date | null,
  kind: Kind,
  now: Date,
  showDate: boolean
) {
  if (!date) return 'Sem prazo';
  const day = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  ).getTime();
  const today = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1
  ).getTime();
  const relative =
    !showDate && day === today
      ? 'Hoje'
      : !showDate && day === tomorrow
        ? 'Amanhã'
        : date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
  return kind === 'birthday'
    ? relative
    : `${relative} · ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

export function UpcomingReminders() {
  const { accountId, user, profile, profileLoading, hasAdvancedFeature } =
    useAuth();
  const userId = user?.id;
  const profileId = profile?.id;
  const salesEnabled = hasAdvancedFeature('sales_actions');
  const [items, setItems] = useState<Reminder[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const requestSequence = useRef(0);

  const load = useCallback(async () => {
    if (!accountId || !userId || profileLoading) return;
    const request = ++requestSequence.current;
    const db = createClient();
    const current = new Date();
    const failures: string[] = [];
    const reminders: Reminder[] = [];
    // Page through results so pending items do not disappear at the API row limit.
    async function birthdays() {
      const rows: BirthdayRow[] = [];
      for (let start = 0; ; start += PAGE_SIZE) {
        const { data, error } = await db
          .from('contacts')
          .select('id,name,phone,birthday_day,birthday_month,birthday_year')
          .eq('account_id', accountId)
          .not('birthday_day', 'is', null)
          .not('birthday_month', 'is', null)
          .order('id')
          .range(start, start + PAGE_SIZE - 1);
        if (error) throw error;
        rows.push(...(data as BirthdayRow[]));
        if (data.length < PAGE_SIZE) break;
      }
      return getUpcomingBirthdays(
        rows.map((row) => ({
          id: row.id,
          name: row.name,
          phone: row.phone,
          day: row.birthday_day,
          month: row.birthday_month,
          year: row.birthday_year,
        })),
        current,
        30
      ).map((birthday): Reminder => ({
        id: birthday.id,
        kind: 'birthday',
        title: birthday.name || birthday.phone || 'Contato sem nome',
        detail: `${birthday.nextDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' })}${birthday.turningAge !== null ? ` · ${birthday.turningAge} anos` : ''}`,
        date: birthday.nextDate,
        href: `/contacts?contact=${encodeURIComponent(birthday.id)}`,
        overdue: false,
      }));
    }
    async function appointments() {
      const rows: AppointmentRow[] = [];
      for (let start = 0; ; start += PAGE_SIZE) {
        const { data, error } = await db
          .from('contact_appointments')
          .select('id,contact_id,title,scheduled_at,status')
          .eq('account_id', accountId)
          .eq('user_id', userId)
          .eq('status', 'scheduled')
          .order('scheduled_at')
          .order('id')
          .range(start, start + PAGE_SIZE - 1);
        if (error) throw error;
        rows.push(...(data as AppointmentRow[]));
        if (data.length < PAGE_SIZE) break;
      }
      const ids = [...new Set(rows.map((row) => row.contact_id))];
      const contacts: ContactRow[] = [];
      for (let start = 0; start < ids.length; start += CONTACT_BATCH_SIZE) {
        const { data, error } = await db
          .from('contacts')
          .select('id,name,phone')
          .eq('account_id', accountId)
          .in('id', ids.slice(start, start + CONTACT_BATCH_SIZE));
        if (error) throw error;
        contacts.push(...(data as ContactRow[]));
      }
      const byId = new Map(contacts.map((contact) => [contact.id, contact]));
      return rows.map((row): Reminder => {
        const date = new Date(row.scheduled_at);
        const contact = byId.get(row.contact_id);
        return {
          id: row.id,
          kind: 'appointment',
          title: row.title,
          detail: contact?.name || contact?.phone || 'Contato',
          date,
          href: `/agenda?appointment=${encodeURIComponent(row.id)}&date=${encodeURIComponent(row.scheduled_at)}`,
          overdue: isAppointmentOverdue(row.scheduled_at, row.status, current),
        };
      });
    }
    async function tasks() {
      if (!salesEnabled) return [];
      const responses = await Promise.all(
        ['open', 'in_progress'].map((status) =>
          fetch(`/api/sales/tasks?status=${status}`, { cache: 'no-store' })
        )
      );
      if (responses.some((response) => !response.ok))
        throw new Error('tasks failed');
      const bodies = await Promise.all(
        responses.map((response) => response.json())
      );
      return (bodies.flatMap((body) => body.tasks ?? []) as SalesTask[])
        .filter((task) => !task.assigned_to || task.assigned_to === profileId)
        .map((task): Reminder => {
          const date = task.due_at ? new Date(task.due_at) : null;
          return {
            id: task.id,
            kind: 'task',
            title: task.title,
            detail:
              task.contact?.name || task.deal?.title || 'Tarefa comercial',
            date,
            href: '/agenda?view=queue',
            overdue: !!date && date < current,
          };
        });
    }
    const results = await Promise.allSettled([
      appointments(),
      birthdays(),
      tasks(),
    ]);
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') reminders.push(...result.value);
      else {
        console.error('[dashboard] reminders failed:', result.reason);
        failures.push(['compromissos', 'aniversários', 'tarefas'][index]);
      }
    });
    if (request !== requestSequence.current) return;
    setNow(current);
    setErrors(failures);
    setItems(reminders);
  }, [accountId, userId, profileId, profileLoading, salesEnabled]);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.clearInterval(timer);
    };
  }, [load]);

  const ordered = useMemo(
    () =>
      [...(items ?? [])].sort((a, b) => {
        if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
        return (
          (a.date?.getTime() ?? Infinity) - (b.date?.getTime() ?? Infinity)
        );
      }),
    [items]
  );
  const filtered = ordered.filter(
    (item) => filter === 'all' || item.kind === filter
  );
  const shown = expanded ? filtered : filtered.slice(0, 4);
  const filters: { id: Filter; label: string }[] = [
    { id: 'all', label: 'Todos' },
    { id: 'appointment', label: 'Compromissos' },
    ...(salesEnabled ? [{ id: 'task' as const, label: 'Tarefas' }] : []),
    { id: 'birthday', label: 'Aniversários' },
  ];

  return (
    <section
      className="border-border nova:rounded-2xl nova:border-border/70 nova:bg-card/75 nova:shadow-[var(--nova-shadow-sm)] bg-card overflow-hidden rounded-xl border"
      aria-label="Próximos lembretes"
    >
      <div className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl">
            <CalendarClock className="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-foreground font-semibold">
              Próximos lembretes
            </h2>
            <p className="text-muted-foreground text-xs">
              Aniversários dos próximos 30 dias
            </p>
          </div>
        </div>
        <Link
          href="/agenda"
          className="text-primary inline-flex min-h-11 shrink-0 items-center gap-1 text-xs font-semibold hover:underline"
        >
          Ver agenda <ChevronRight className="size-4" />
        </Link>
      </div>
      <div
        className="flex flex-wrap gap-2 px-4 py-4 sm:px-5"
        aria-label="Filtrar lembretes"
      >
        {filters.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={filter === option.id}
            onClick={() => {
              setFilter(option.id);
              setExpanded(false);
            }}
            className={`min-h-9 rounded-full px-3 text-xs font-semibold transition ${filter === option.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'}`}
          >
            {option.label}{' '}
            {items !== null ? (
              <span className="ml-1 opacity-80">
                {option.id === 'all'
                  ? items.length
                  : items.filter((item) => item.kind === option.id).length}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {errors.length > 0 && (
        <p
          role="alert"
          className="border-border border-t px-5 py-3 text-xs text-red-600 dark:text-red-400"
        >
          Não foi possível carregar: {errors.join(', ')}. Tente novamente ao
          retornar ao painel.
        </p>
      )}
      {items === null ? (
        <div className="text-muted-foreground flex items-center justify-center gap-2 px-5 py-7 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Carregando lembretes...
        </div>
      ) : filtered.length === 0 ? (
        <p className="border-border text-muted-foreground border-t px-5 py-6 text-sm">
          Nenhum lembrete nesta categoria.
        </p>
      ) : (
        <div className="divide-border border-border divide-y border-t">
          {shown.map((item) => {
            const Icon =
              item.kind === 'birthday'
                ? Cake
                : item.kind === 'task'
                  ? ListTodo
                  : CalendarClock;
            return (
              <Link
                key={`${item.kind}-${item.id}`}
                href={item.href}
                className="group hover:bg-muted/45 flex min-h-16 items-center gap-3 px-4 py-3 transition-colors sm:px-5"
              >
                <span
                  className={`flex size-9 shrink-0 items-center justify-center rounded-full ${item.overdue ? 'bg-red-500/10 text-red-600 dark:text-red-400' : item.kind === 'birthday' ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400' : 'bg-primary/10 text-primary'}`}
                >
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="text-foreground line-clamp-2 text-sm font-medium sm:block sm:truncate">
                    {item.title}
                  </span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {labels[item.kind]} · {item.detail}
                  </span>
                </span>
                <span
                  className={`shrink-0 text-right text-xs font-semibold ${item.overdue ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}
                >
                  {item.overdue && <span className="block">Atrasado</span>}
                  {dateLabel(item.date, item.kind, now, item.overdue)}
                </span>
                <ChevronRight
                  className="text-muted-foreground size-4 shrink-0"
                  aria-hidden="true"
                />
              </Link>
            );
          })}
        </div>
      )}
      {filtered.length > 4 && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className="border-border text-primary hover:bg-muted/45 flex min-h-11 w-full items-center justify-center gap-1 border-t text-xs font-semibold"
        >
          {expanded ? 'Mostrar menos' : `Ver todos (${filtered.length})`}{' '}
          <ChevronDown
            className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </button>
      )}
    </section>
  );
}
