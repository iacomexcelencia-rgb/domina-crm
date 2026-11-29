'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addMonths,
  addWeeks,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  parseISO,
  startOfDay,
  subMonths,
  subWeeks,
} from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  AlarmClock,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  ExternalLink,
  List,
  Loader2,
  Pencil,
  Phone,
  RotateCcw,
  UserRound,
  UsersRound,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { AppointmentDialog } from '@/components/contacts/appointment-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import {
  getCalendarDays,
  getCalendarRange,
  isAppointmentOverdue,
  type CalendarView,
} from '@/lib/appointments/calendar';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type {
  Contact,
  ContactAppointment,
  ContactAppointmentKind,
  ContactAppointmentStatus,
  Deal,
  Pipeline,
  PipelineStage,
  Profile,
} from '@/types';

interface CalendarAppointment extends ContactAppointment {
  contact?: Pick<Contact, 'id' | 'name' | 'phone' | 'company'>;
  deal?: Pick<Deal, 'id' | 'title' | 'pipeline_id' | 'stage_id'>;
  profile?: Pick<Profile, 'user_id' | 'full_name'>;
  pipeline?: Pick<Pipeline, 'id' | 'name'>;
  stage?: Pick<PipelineStage, 'id' | 'name' | 'color'>;
}

const KIND_LABELS: Record<ContactAppointmentKind, string> = {
  call: 'Ligação',
  meeting: 'Reunião',
  follow_up: 'Retorno',
  other: 'Outro compromisso',
};

const STATUS_LABELS: Record<ContactAppointmentStatus, string> = {
  scheduled: 'Agendado',
  completed: 'Concluído',
  cancelled: 'Cancelado',
};

const KIND_TONES: Record<ContactAppointmentKind, string> = {
  call: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  meeting:
    'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  follow_up:
    'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  other:
    'border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300',
};

const WEEKDAY_LABELS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

function dayKey(value: Date | string): string {
  const date = typeof value === 'string' ? parseISO(value) : value;
  return format(date, 'yyyy-MM-dd');
}

function appointmentName(appointment: CalendarAppointment): string {
  return appointment.contact?.name || appointment.contact?.phone || 'Contato';
}

function appointmentTone(appointment: CalendarAppointment): string {
  if (appointment.status === 'cancelled') {
    return 'border-border bg-muted text-muted-foreground line-through';
  }
  if (appointment.status === 'completed') {
    return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  }
  if (isAppointmentOverdue(appointment.scheduled_at, appointment.status)) {
    return 'border-destructive/35 bg-destructive/10 text-destructive';
  }
  return KIND_TONES[appointment.kind];
}

function formatPeriod(anchor: Date, view: CalendarView): string {
  if (view === 'month') {
    const label = format(anchor, "MMMM 'de' yyyy", { locale: ptBR });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  const range = getCalendarRange(anchor, view);
  if (view === 'week') {
    return `${format(range.start, 'dd MMM', { locale: ptBR })} – ${format(range.end, 'dd MMM yyyy', { locale: ptBR })}`;
  }
  return `${format(range.start, 'dd MMM', { locale: ptBR })} – ${format(range.end, 'dd MMM yyyy', { locale: ptBR })}`;
}

function AppointmentTooltip({
  appointment,
}: {
  appointment: CalendarAppointment;
}) {
  return (
    <div className="w-64 space-y-2 py-1 text-left">
      <div>
        <p className="font-semibold">{appointmentName(appointment)}</p>
        <p className="text-background/75">{appointment.title}</p>
      </div>
      <div className="text-background/80 space-y-1 text-[11px]">
        <p>
          {format(parseISO(appointment.scheduled_at), "dd/MM/yyyy 'às' HH:mm")}
        </p>
        <p>
          {KIND_LABELS[appointment.kind]} · {STATUS_LABELS[appointment.status]}
        </p>
        {appointment.profile?.full_name ? (
          <p>Responsável: {appointment.profile.full_name}</p>
        ) : null}
        {appointment.pipeline?.name ? (
          <p>
            {appointment.pipeline.name}
            {appointment.stage?.name ? ` · ${appointment.stage.name}` : ''}
          </p>
        ) : null}
        {appointment.details ? (
          <p className="line-clamp-3">{appointment.details}</p>
        ) : null}
      </div>
      <p className="text-background/70 text-[10px] font-medium">
        Clique para abrir
      </p>
    </div>
  );
}

function AppointmentChip({
  appointment,
  onOpen,
  compact = false,
}: {
  appointment: CalendarAppointment;
  onOpen: (appointment: CalendarAppointment) => void;
  compact?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpen(appointment);
            }}
            className={cn(
              'flex w-full min-w-0 items-center gap-1.5 rounded-md border px-2 py-1 text-left text-[11px] font-medium transition hover:brightness-95',
              appointmentTone(appointment),
              compact && 'py-1.5 text-xs'
            )}
          />
        }
      >
        <span className="shrink-0 tabular-nums">
          {format(parseISO(appointment.scheduled_at), 'HH:mm')}
        </span>
        <span className="truncate">{appointmentName(appointment)}</span>
      </TooltipTrigger>
      <TooltipContent side="top" className="block max-w-none px-3 py-2">
        <AppointmentTooltip appointment={appointment} />
      </TooltipContent>
    </Tooltip>
  );
}

function AppointmentDetails({
  appointment,
  open,
  onOpenChange,
  onEdit,
  onChanged,
  canEdit,
}: {
  appointment: CalendarAppointment | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: (appointment: CalendarAppointment) => void;
  onChanged: () => void | Promise<void>;
  canEdit: boolean;
}) {
  const [updating, setUpdating] = useState<ContactAppointmentStatus | null>(
    null
  );

  async function changeStatus(status: ContactAppointmentStatus) {
    if (!appointment) return;
    setUpdating(status);
    const { error } = await createClient()
      .from('contact_appointments')
      .update({ status })
      .eq('id', appointment.id);
    setUpdating(null);
    if (error) {
      toast.error('Não foi possível atualizar o agendamento');
      return;
    }
    await onChanged();
    toast.success(
      status === 'completed'
        ? 'Agendamento concluído'
        : status === 'cancelled'
          ? 'Agendamento cancelado'
          : 'Agendamento reaberto'
    );
    onOpenChange(false);
  }

  if (!appointment) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarCheck className="text-primary size-5" />
            {appointment.title}
          </DialogTitle>
          <DialogDescription>
            {format(
              parseISO(appointment.scheduled_at),
              "EEEE, dd 'de' MMMM 'às' HH:mm",
              {
                locale: ptBR,
              }
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="border-border bg-muted/40 flex items-center gap-3 rounded-xl border p-3">
            <div className="bg-primary/10 flex size-10 shrink-0 items-center justify-center rounded-lg">
              <UserRound className="text-primary size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">
                {appointmentName(appointment)}
              </p>
              <p className="text-muted-foreground truncate text-xs">
                {appointment.contact?.phone || 'Telefone não informado'}
                {appointment.contact?.company
                  ? ` · ${appointment.contact.company}`
                  : ''}
              </p>
            </div>
            {appointment.contact?.phone ? (
              <Button
                variant="outline"
                size="icon-sm"
                render={<a href={`tel:${appointment.contact.phone}`} />}
              >
                <Phone className="size-4" />
                <span className="sr-only">Ligar</span>
              </Button>
            ) : null}
          </div>

          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="border-border rounded-lg border p-3">
              <dt className="text-muted-foreground text-xs">Tipo</dt>
              <dd className="mt-1 font-medium">
                {KIND_LABELS[appointment.kind]}
              </dd>
            </div>
            <div className="border-border rounded-lg border p-3">
              <dt className="text-muted-foreground text-xs">Status</dt>
              <dd className="mt-1 font-medium">
                {STATUS_LABELS[appointment.status]}
              </dd>
            </div>
            <div className="border-border rounded-lg border p-3">
              <dt className="text-muted-foreground text-xs">Responsável</dt>
              <dd className="mt-1 truncate font-medium">
                {appointment.profile?.full_name || 'Não identificado'}
              </dd>
            </div>
            <div className="border-border rounded-lg border p-3">
              <dt className="text-muted-foreground text-xs">Funil e etapa</dt>
              <dd className="mt-1 truncate font-medium">
                {appointment.pipeline?.name || 'Sem negócio vinculado'}
                {appointment.stage?.name ? ` · ${appointment.stage.name}` : ''}
              </dd>
            </div>
          </dl>

          {appointment.details ? (
            <div className="border-border rounded-lg border p-3">
              <p className="text-muted-foreground text-xs">Detalhes</p>
              <p className="mt-1 text-sm whitespace-pre-wrap">
                {appointment.details}
              </p>
            </div>
          ) : null}

          {appointment.deal ? (
            <Button
              variant="ghost"
              size="sm"
              render={<Link href="/pipelines" />}
            >
              <ExternalLink className="size-4" />
              Abrir funil
            </Button>
          ) : null}
        </div>

        {canEdit ? (
          <DialogFooter className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {appointment.status === 'scheduled' ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onEdit(appointment)}
                  className="sm:col-span-2"
                >
                  <Pencil className="size-4" />
                  Editar ou reagendar
                </Button>
                <Button
                  type="button"
                  onClick={() => changeStatus('completed')}
                  disabled={!!updating}
                >
                  {updating === 'completed' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  Concluir
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => changeStatus('cancelled')}
                  disabled={!!updating}
                >
                  {updating === 'cancelled' ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <X className="size-4" />
                  )}
                  Cancelar
                </Button>
              </>
            ) : (
              <Button
                type="button"
                onClick={() => changeStatus('scheduled')}
                disabled={!!updating}
                className="sm:col-span-2"
              >
                {updating === 'scheduled' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RotateCcw className="size-4" />
                )}
                Reabrir agendamento
              </Button>
            )}
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function AppointmentsCalendar() {
  const supabase = createClient();
  const { accountId, user } = useAuth();
  const canEdit = useCan('send-messages');
  const [view, setView] = useState<CalendarView>('month');
  const [anchor, setAnchor] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => new Date());
  const [appointments, setAppointments] = useState<CalendarAppointment[]>([]);
  const [profiles, setProfiles] = useState<
    Pick<Profile, 'user_id' | 'full_name'>[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [kindFilter, setKindFilter] = useState<'all' | ContactAppointmentKind>(
    'all'
  );
  const [statusFilter, setStatusFilter] = useState<
    'all' | ContactAppointmentStatus
  >('scheduled');
  const [ownerFilter, setOwnerFilter] = useState('mine');
  const [createOpen, setCreateOpen] = useState(false);
  const [createDate, setCreateDate] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [selectedAppointment, setSelectedAppointment] =
    useState<CalendarAppointment | null>(null);
  const appointmentQueryHandled = useRef(false);
  const appointmentsRequest = useRef(0);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('date');
    if (!value) return;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return;
    // The requested appointment may be outside the calendar's initial month.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAnchor(date);
    setSelectedDay(date);
  }, []);

  const range = useMemo(() => getCalendarRange(anchor, view), [anchor, view]);
  const days = useMemo(() => getCalendarDays(anchor, view), [anchor, view]);

  const loadAppointments = useCallback(async () => {
    if (!accountId) return;
    const request = ++appointmentsRequest.current;
    setLoading(true);
    const [appointmentResult, profileResult] = await Promise.all([
      supabase
        .from('contact_appointments')
        .select('*')
        .eq('account_id', accountId)
        .gte('scheduled_at', range.start.toISOString())
        .lte('scheduled_at', range.end.toISOString())
        .order('scheduled_at', { ascending: true }),
      supabase
        .from('profiles')
        .select('user_id, full_name')
        .eq('account_id', accountId)
        .order('full_name'),
    ]);

    if (request !== appointmentsRequest.current) return;
    if (appointmentResult.error) {
      toast.error('Não foi possível carregar a agenda');
      setLoading(false);
      return;
    }

    const rows = (appointmentResult.data ?? []) as ContactAppointment[];
    const contactIds = [...new Set(rows.map((row) => row.contact_id))];
    const dealIds = [
      ...new Set(rows.map((row) => row.deal_id).filter(Boolean)),
    ] as string[];

    const [contactResult, dealResult] = await Promise.all([
      contactIds.length
        ? supabase
            .from('contacts')
            .select('id, name, phone, company')
            .in('id', contactIds)
        : Promise.resolve({ data: [] }),
      dealIds.length
        ? supabase
            .from('deals')
            .select('id, title, pipeline_id, stage_id')
            .in('id', dealIds)
        : Promise.resolve({ data: [] }),
    ]);

    const deals = (dealResult.data ?? []) as Pick<
      Deal,
      'id' | 'title' | 'pipeline_id' | 'stage_id'
    >[];
    const pipelineIds = [...new Set(deals.map((deal) => deal.pipeline_id))];
    const stageIds = [...new Set(deals.map((deal) => deal.stage_id))];
    const [pipelineResult, stageResult] = await Promise.all([
      pipelineIds.length
        ? supabase.from('pipelines').select('id, name').in('id', pipelineIds)
        : Promise.resolve({ data: [] }),
      stageIds.length
        ? supabase
            .from('pipeline_stages')
            .select('id, name, color')
            .in('id', stageIds)
        : Promise.resolve({ data: [] }),
    ]);

    const contacts = new Map(
      ((contactResult.data ?? []) as CalendarAppointment['contact'][]).map(
        (contact) => [contact?.id, contact]
      )
    );
    const dealMap = new Map(deals.map((deal) => [deal.id, deal]));
    const profileRows = (profileResult.data ?? []) as Pick<
      Profile,
      'user_id' | 'full_name'
    >[];
    const profileMap = new Map(
      profileRows.map((profile) => [profile.user_id, profile])
    );
    const pipelineMap = new Map(
      ((pipelineResult.data ?? []) as Pick<Pipeline, 'id' | 'name'>[]).map(
        (pipeline) => [pipeline.id, pipeline]
      )
    );
    const stageMap = new Map(
      (
        (stageResult.data ?? []) as Pick<
          PipelineStage,
          'id' | 'name' | 'color'
        >[]
      ).map((stage) => [stage.id, stage])
    );

    if (request !== appointmentsRequest.current) return;
    setProfiles(profileRows);
    setAppointments(
      rows.map((row) => {
        const deal = row.deal_id ? dealMap.get(row.deal_id) : undefined;
        return {
          ...row,
          contact: contacts.get(row.contact_id),
          deal,
          profile: profileMap.get(row.user_id),
          pipeline: deal ? pipelineMap.get(deal.pipeline_id) : undefined,
          stage: deal ? stageMap.get(deal.stage_id) : undefined,
        };
      })
    );
    setLoading(false);
  }, [accountId, range.end, range.start, supabase]);

  useEffect(() => {
    void loadAppointments();
  }, [loadAppointments]);

  useEffect(() => {
    if (!accountId) return;
    const channel = supabase
      .channel(`appointments-calendar-${accountId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'contact_appointments',
          filter: `account_id=eq.${accountId}`,
        },
        () => void loadAppointments()
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [accountId, loadAppointments, supabase]);

  const contextAppointments = useMemo(
    () =>
      appointments.filter((appointment) => {
        if (kindFilter !== 'all' && appointment.kind !== kindFilter)
          return false;
        if (ownerFilter === 'mine' && appointment.user_id !== user?.id)
          return false;
        if (
          ownerFilter !== 'all' &&
          ownerFilter !== 'mine' &&
          appointment.user_id !== ownerFilter
        )
          return false;
        return true;
      }),
    [appointments, kindFilter, ownerFilter, user?.id]
  );

  const filteredAppointments = useMemo(
    () =>
      contextAppointments.filter(
        (appointment) =>
          statusFilter === 'all' || appointment.status === statusFilter
      ),
    [contextAppointments, statusFilter]
  );

  const appointmentsByDay = useMemo(() => {
    const map = new Map<string, CalendarAppointment[]>();
    for (const appointment of filteredAppointments) {
      const key = dayKey(appointment.scheduled_at);
      map.set(key, [...(map.get(key) ?? []), appointment]);
    }
    return map;
  }, [filteredAppointments]);

  useEffect(() => {
    if (appointmentQueryHandled.current || appointments.length === 0) return;
    const requestedId = new URLSearchParams(window.location.search).get(
      'appointment'
    );
    if (!requestedId) return;
    const requested = appointments.find(
      (appointment) => appointment.id === requestedId
    );
    if (requested) {
      appointmentQueryHandled.current = true;
      setSelectedAppointment(requested);
      setDetailsOpen(true);
    }
  }, [appointments]);

  const scheduledCount = contextAppointments.filter(
    (item) => item.status === 'scheduled'
  ).length;
  const completedCount = contextAppointments.filter(
    (item) => item.status === 'completed'
  ).length;
  const overdueCount = contextAppointments.filter((item) =>
    isAppointmentOverdue(item.scheduled_at, item.status)
  ).length;
  const todayCount = contextAppointments.filter(
    (item) =>
      item.status === 'scheduled' &&
      isSameDay(parseISO(item.scheduled_at), new Date())
  ).length;
  const upcoming = filteredAppointments
    .filter(
      (item) =>
        item.status === 'scheduled' &&
        parseISO(item.scheduled_at).getTime() >=
          startOfDay(new Date()).getTime()
    )
    .slice(0, 7);

  function movePeriod(direction: -1 | 1) {
    setAnchor((current) => {
      const next =
        view === 'month'
          ? direction > 0
            ? addMonths(current, 1)
            : subMonths(current, 1)
          : view === 'week'
            ? direction > 0
              ? addWeeks(current, 1)
              : subWeeks(current, 1)
            : addWeeks(current, direction * 4);
      setSelectedDay(next);
      return next;
    });
  }

  function openCreate(day = new Date()) {
    setCreateDate(format(day, 'yyyy-MM-dd'));
    setCreateOpen(true);
  }

  function openDetails(appointment: CalendarAppointment) {
    setSelectedAppointment(appointment);
    setDetailsOpen(true);
  }

  function openEditor(appointment: CalendarAppointment) {
    setDetailsOpen(false);
    setSelectedAppointment(appointment);
    setEditorOpen(true);
  }

  const listGroups = [...appointmentsByDay.entries()].sort(([a], [b]) =>
    a.localeCompare(b)
  );
  const summaryCards: Array<{
    label: string;
    value: number;
    icon: LucideIcon;
    color: string;
  }> = [
    {
      label: 'Hoje',
      value: todayCount,
      icon: CalendarDays,
      color: 'text-primary',
    },
    {
      label: 'Agendados',
      value: scheduledCount,
      icon: Clock3,
      color: 'text-blue-600',
    },
    {
      label: 'Concluídos',
      value: completedCount,
      icon: CalendarCheck,
      color: 'text-emerald-600',
    },
    {
      label: 'Atrasados',
      value: overdueCount,
      icon: CircleAlert,
      color: 'text-destructive',
    },
  ];

  return (
    <TooltipProvider delay={250}>
      <div className="space-y-5">
        <div className="nova:rounded-2xl nova:border nova:border-border/70 glass-panel nova:p-5 nova:shadow-[var(--nova-shadow-sm)] flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-foreground text-2xl font-bold">Agenda</h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Organize ligações, reuniões e retornos do time comercial.
            </p>
          </div>
          {canEdit ? (
            <Button onClick={() => openCreate()}>
              <CalendarPlus className="size-4" />
              Novo agendamento
            </Button>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {summaryCards.map(({ label, value, icon: Icon, color }) => (
            <div
              key={label}
              className="border-border bg-card nova:rounded-2xl nova:border-border/70 nova:bg-card/72 nova:shadow-[var(--nova-shadow-sm)] nova:backdrop-blur-xl rounded-xl border p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-muted-foreground text-xs font-medium">
                  {label}
                </p>
                <Icon className={cn('size-4', color)} />
              </div>
              <p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
            </div>
          ))}
        </div>

        <div className="border-border bg-card nova:rounded-2xl nova:border-border/70 nova:bg-card/72 nova:shadow-sm nova:backdrop-blur-xl flex flex-col gap-3 rounded-xl border p-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => movePeriod(-1)}
            >
              <ChevronLeft className="size-4" />
              <span className="sr-only">Período anterior</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const today = new Date();
                setAnchor(today);
                setSelectedDay(today);
              }}
            >
              Hoje
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              onClick={() => movePeriod(1)}
            >
              <ChevronRight className="size-4" />
              <span className="sr-only">Próximo período</span>
            </Button>
            <p className="ml-2 text-sm font-semibold sm:text-base">
              {formatPeriod(anchor, view)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={ownerFilter}
              onChange={(event) => setOwnerFilter(event.target.value)}
              aria-label="Filtrar por responsável"
              className="border-border bg-background h-9 rounded-lg border px-2.5 text-sm"
            >
              <option value="mine">Meus agendamentos</option>
              <option value="all">Toda a equipe</option>
              {profiles
                .filter((profile) => profile.user_id !== user?.id)
                .map((profile) => (
                  <option key={profile.user_id} value={profile.user_id}>
                    {profile.full_name}
                  </option>
                ))}
            </select>
            <select
              value={kindFilter}
              onChange={(event) =>
                setKindFilter(event.target.value as typeof kindFilter)
              }
              aria-label="Filtrar por tipo"
              className="border-border bg-background h-9 rounded-lg border px-2.5 text-sm"
            >
              <option value="all">Todos os tipos</option>
              {Object.entries(KIND_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value as typeof statusFilter)
              }
              aria-label="Filtrar por status"
              className="border-border bg-background h-9 rounded-lg border px-2.5 text-sm"
            >
              <option value="scheduled">Agendados</option>
              <option value="completed">Concluídos</option>
              <option value="cancelled">Cancelados</option>
              <option value="all">Todos os status</option>
            </select>
            <div className="border-border bg-muted/40 flex rounded-lg border p-1">
              {(
                [
                  ['month', CalendarDays, 'Mês'],
                  ['week', UsersRound, 'Semana'],
                  ['list', List, 'Lista'],
                ] as const
              ).map(([value, Icon, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setView(value)}
                  aria-label={`Visualização ${label}`}
                  className={cn(
                    'flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition',
                    view === value
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <Icon className="size-3.5" />
                  <span className="hidden sm:inline">{label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="border-border bg-card nova:rounded-2xl nova:border-border/70 nova:bg-card/76 nova:shadow-[var(--nova-shadow-lg)] min-w-0 overflow-hidden rounded-xl border">
            {loading ? (
              <div className="flex h-[520px] items-center justify-center">
                <Loader2 className="text-primary size-6 animate-spin" />
              </div>
            ) : view === 'list' ? (
              <div className="divide-border min-h-[420px] divide-y">
                {listGroups.length === 0 ? (
                  <div className="flex h-80 flex-col items-center justify-center text-center">
                    <CalendarDays className="text-muted-foreground/50 size-10" />
                    <p className="mt-3 text-sm font-medium">
                      Nenhum agendamento neste período
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs">
                      Crie um compromisso para começar a organizar a agenda.
                    </p>
                  </div>
                ) : (
                  listGroups.map(([key, items]) => (
                    <div
                      key={key}
                      className="grid gap-3 p-4 sm:grid-cols-[150px_1fr]"
                    >
                      <div>
                        <p className="text-sm font-semibold capitalize">
                          {format(parseISO(`${key}T12:00:00`), 'EEEE', {
                            locale: ptBR,
                          })}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          {format(parseISO(`${key}T12:00:00`), "dd 'de' MMMM", {
                            locale: ptBR,
                          })}
                        </p>
                      </div>
                      <div className="space-y-2">
                        {items.map((appointment) => (
                          <AppointmentChip
                            key={appointment.id}
                            appointment={appointment}
                            onOpen={openDetails}
                            compact
                          />
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <>
                <div className="border-border bg-muted/30 grid grid-cols-7 border-b">
                  {WEEKDAY_LABELS.map((label) => (
                    <div
                      key={label}
                      className="text-muted-foreground px-1 py-2 text-center text-[11px] font-semibold tracking-wide uppercase sm:text-xs"
                    >
                      {label}
                    </div>
                  ))}
                </div>

                <div className="hidden grid-cols-7 md:grid">
                  {days.map((day) => {
                    const items = appointmentsByDay.get(dayKey(day)) ?? [];
                    return (
                      <div
                        key={day.toISOString()}
                        className={cn(
                          'border-border relative min-h-32 border-r border-b p-2 text-left',
                          view === 'week' && 'min-h-[520px]',
                          !isSameMonth(day, anchor) &&
                            view === 'month' &&
                            'bg-muted/20'
                        )}
                      >
                        {canEdit && (
                          <button
                            type="button"
                            aria-label={`Novo agendamento em ${format(day, 'dd/MM/yyyy')}`}
                            onClick={() => openCreate(day)}
                            className="hover:bg-muted/25 focus-visible:ring-primary absolute inset-0 transition focus-visible:ring-2 focus-visible:ring-inset"
                          />
                        )}
                        <span
                          className={cn(
                            'pointer-events-none relative mb-2 flex size-7 items-center justify-center rounded-full text-xs font-medium',
                            isToday(day) &&
                              'bg-primary text-primary-foreground',
                            !isSameMonth(day, anchor) &&
                              view === 'month' &&
                              !isToday(day) &&
                              'text-muted-foreground'
                          )}
                        >
                          {format(day, 'd')}
                        </span>
                        <div className="pointer-events-none relative space-y-1 [&_button]:pointer-events-auto">
                          {items
                            .slice(0, view === 'week' ? 12 : 3)
                            .map((appointment) => (
                              <AppointmentChip
                                key={appointment.id}
                                appointment={appointment}
                                onOpen={openDetails}
                              />
                            ))}
                          {items.length > (view === 'week' ? 12 : 3) ? (
                            <span className="text-primary block px-1 text-[11px] font-medium">
                              +{items.length - (view === 'week' ? 12 : 3)}{' '}
                              agendamentos
                            </span>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="md:hidden">
                  <div className="grid grid-cols-7">
                    {days.map((day) => {
                      const items = appointmentsByDay.get(dayKey(day)) ?? [];
                      const selected = isSameDay(day, selectedDay);
                      return (
                        <button
                          key={day.toISOString()}
                          type="button"
                          onClick={() => setSelectedDay(day)}
                          className={cn(
                            'border-border flex min-h-14 flex-col items-center justify-center border-r border-b text-xs',
                            selected && 'bg-primary/10 text-primary',
                            !isSameMonth(day, anchor) &&
                              view === 'month' &&
                              'text-muted-foreground/60'
                          )}
                        >
                          <span
                            className={cn(
                              'flex size-6 items-center justify-center rounded-full',
                              isToday(day) &&
                                'bg-primary text-primary-foreground'
                            )}
                          >
                            {format(day, 'd')}
                          </span>
                          {items.length > 0 ? (
                            <span className="bg-primary mt-1 size-1.5 rounded-full" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  <div className="min-h-44 space-y-2 p-3">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-semibold capitalize">
                        {format(selectedDay, "EEEE, dd 'de' MMMM", {
                          locale: ptBR,
                        })}
                      </p>
                      {canEdit ? (
                        <Button
                          size="icon-sm"
                          variant="outline"
                          onClick={() => openCreate(selectedDay)}
                        >
                          <CalendarPlus className="size-4" />
                        </Button>
                      ) : null}
                    </div>
                    {(appointmentsByDay.get(dayKey(selectedDay)) ?? [])
                      .length === 0 ? (
                      <p className="text-muted-foreground py-6 text-center text-xs">
                        Nenhum agendamento neste dia.
                      </p>
                    ) : (
                      (appointmentsByDay.get(dayKey(selectedDay)) ?? []).map(
                        (appointment) => (
                          <AppointmentChip
                            key={appointment.id}
                            appointment={appointment}
                            onOpen={openDetails}
                            compact
                          />
                        )
                      )
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          <aside className="border-border bg-card nova:rounded-2xl nova:border-border/70 nova:bg-card/72 nova:shadow-[var(--nova-shadow-sm)] nova:backdrop-blur-xl space-y-3 rounded-xl border p-4">
            <div className="flex items-center gap-2">
              <AlarmClock className="text-primary size-4" />
              <h2 className="text-sm font-semibold">Próximos no período</h2>
            </div>
            {upcoming.length === 0 ? (
              <div className="border-border rounded-lg border border-dashed p-5 text-center">
                <p className="text-muted-foreground text-xs">
                  Nenhum compromisso futuro com os filtros atuais.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {upcoming.map((appointment) => (
                  <button
                    key={appointment.id}
                    type="button"
                    onClick={() => openDetails(appointment)}
                    className="border-border hover:border-primary/30 hover:bg-primary/5 w-full rounded-lg border p-3 text-left transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold">
                        {appointmentName(appointment)}
                      </p>
                      <span className="text-primary shrink-0 text-[10px]">
                        {format(parseISO(appointment.scheduled_at), 'HH:mm')}
                      </span>
                    </div>
                    <p className="text-muted-foreground mt-1 truncate text-[11px]">
                      {appointment.title}
                    </p>
                    <p className="text-muted-foreground/80 mt-1 text-[10px]">
                      {format(parseISO(appointment.scheduled_at), 'dd MMM', {
                        locale: ptBR,
                      })}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </aside>
        </div>

        <AppointmentDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          initialDate={createDate}
          onCreated={loadAppointments}
        />

        <AppointmentDetails
          appointment={selectedAppointment}
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          onEdit={openEditor}
          onChanged={loadAppointments}
          canEdit={canEdit}
        />

        <AppointmentDialog
          open={editorOpen}
          onOpenChange={setEditorOpen}
          appointment={selectedAppointment}
          contactId={selectedAppointment?.contact_id}
          contactLabel={
            selectedAppointment ? appointmentName(selectedAppointment) : null
          }
          onCreated={loadAppointments}
        />
      </div>
    </TooltipProvider>
  );
}
