'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CalendarClock,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { MicrosoftIntegrationsPanel } from './microsoft-integrations-panel';

interface GoogleStatus {
  configured: boolean;
  connected: boolean;
  status: string;
  email: string | null;
  displayName: string | null;
  lastSyncedAt: string | null;
  lastErrorCode: string | null;
  calendar: {
    id: string;
    externalId: string;
    name: string;
    timezone: string;
    syncEnabled: boolean;
    lastSyncedAt: string | null;
  } | null;
}

interface CalendarOption {
  id: string;
  name: string;
  timezone: string;
  primary: boolean;
}

interface BookingType {
  id: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  timezone: string;
  is_active: boolean;
  publicUrl: string;
}

interface EmailMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  from_email: string | null;
  from_name: string | null;
  to_emails: string[];
  subject: string | null;
  snippet: string | null;
  sent_at: string | null;
  contact_id: string | null;
  sales_task_id: string | null;
}

function formatDate(value: string | null) {
  if (!value) return 'Ainda não sincronizado';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value));
}

export function GoogleIntegrationsWorkspace() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [selectedCalendar, setSelectedCalendar] = useState('');
  const [bookingTypes, setBookingTypes] = useState<BookingType[]>([]);
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [bookingName, setBookingName] = useState('Conversa de 30 minutos');
  const [bookingDescription, setBookingDescription] = useState(
    'Escolha o melhor horário para conversarmos.'
  );
  const [bookingDuration, setBookingDuration] = useState('30');
  const [bookingTimezone, setBookingTimezone] = useState('America/Fortaleza');
  const [bookingStart, setBookingStart] = useState('09:00');
  const [bookingEnd, setBookingEnd] = useState('18:00');
  const [bookingWeekdays, setBookingWeekdays] = useState([1, 2, 3, 4, 5]);
  const [bookingNotice, setBookingNotice] = useState('120');
  const [bookingBuffer, setBookingBuffer] = useState('15');
  const [bookingWindow, setBookingWindow] = useState('60');
  const [bookingConfirmation, setBookingConfirmation] = useState(
    'Agendamento confirmado. Até breve!'
  );
  const [bookingCalendarProvider, setBookingCalendarProvider] = useState<
    'google' | 'microsoft' | 'none'
  >('google');
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailText, setEmailText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const statusResponse = await fetch('/api/integrations/google/status', {
        cache: 'no-store',
      });
      const statusBody = await statusResponse.json();
      if (!statusResponse.ok)
        throw new Error(statusBody.error || 'Falha ao carregar integração.');
      setStatus(statusBody.google);

      const [bookingResponse, emailResponse] = await Promise.all([
        fetch('/api/integrations/booking-types', { cache: 'no-store' }),
        fetch('/api/integrations/google/emails?limit=20', {
          cache: 'no-store',
        }),
      ]);
      if (bookingResponse.ok) {
        const body = await bookingResponse.json();
        setBookingTypes(body.bookingTypes ?? []);
      }
      if (emailResponse.ok) {
        const body = await emailResponse.json();
        setMessages(body.messages ?? []);
      }
      if (statusBody.google.connected) {
        const calendarResponse = await fetch(
          '/api/integrations/google/calendars',
          {
            cache: 'no-store',
          }
        );
        if (calendarResponse.ok) {
          const body = await calendarResponse.json();
          setCalendars(body.calendars ?? []);
          setSelectedCalendar(body.selectedCalendarId ?? '');
        }
      } else {
        setCalendars([]);
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Falha ao carregar integrações.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connectionTone = useMemo(() => {
    if (!status?.configured) return 'Configuração pendente';
    if (status.connected) return 'Conectado com segurança';
    if (status.status === 'error') return 'Reconexão necessária';
    return 'Pronto para conectar';
  }, [status]);

  async function selectCalendar() {
    if (!selectedCalendar) return;
    setSaving('calendar');
    const response = await fetch('/api/integrations/google/calendars', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ calendarId: selectedCalendar }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok)
      return toast.error(body.error || 'Não foi possível salvar o calendário.');
    toast.success('Calendário principal atualizado.');
    await load();
  }

  async function syncNow() {
    setSaving('sync');
    const response = await fetch('/api/integrations/google/sync', {
      method: 'POST',
    });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok)
      return toast.error(
        body.error || 'Não foi possível iniciar a sincronização.'
      );
    toast.success('Sincronização colocada na fila segura.');
  }

  async function disconnect() {
    if (
      !window.confirm(
        'Desconectar o Google desta conta? Os dados já sincronizados serão preservados.'
      )
    )
      return;
    setSaving('disconnect');
    const response = await fetch('/api/integrations/google/disconnect', {
      method: 'POST',
    });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok)
      return toast.error(body.error || 'Não foi possível desconectar.');
    toast.success('Conta Google desconectada.');
    await load();
  }

  async function createBookingType() {
    setSaving('booking');
    const response = await fetch('/api/integrations/booking-types', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: bookingName,
        description: bookingDescription,
        durationMinutes: Number(bookingDuration),
        slotIntervalMinutes: Number(bookingDuration),
        bufferBeforeMinutes: Number(bookingBuffer),
        bufferAfterMinutes: Number(bookingBuffer),
        minimumNoticeMinutes: Number(bookingNotice),
        bookingWindowDays: Number(bookingWindow),
        timezone: bookingTimezone,
        availability: Object.fromEntries(
          bookingWeekdays.map((weekday) => [
            String(weekday),
            [[bookingStart, bookingEnd]],
          ])
        ),
        confirmationMessage: bookingConfirmation,
        calendarProvider: bookingCalendarProvider,
      }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok)
      return toast.error(
        body.error || 'Não foi possível criar a agenda pública.'
      );
    toast.success('Página pública criada.');
    await load();
  }

  async function toggleBookingType(item: BookingType) {
    setSaving(`booking:${item.id}`);
    const response = await fetch(`/api/integrations/booking-types/${item.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: !item.is_active }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok)
      return toast.error(body.error || 'Não foi possível alterar a página.');
    toast.success(item.is_active ? 'Página pausada.' : 'Página reativada.');
    await load();
  }

  async function copyLink(value: string) {
    await navigator.clipboard.writeText(value);
    toast.success('Link copiado.');
  }

  async function sendEmail() {
    const recipients = emailTo
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    setSaving('email');
    const response = await fetch('/api/integrations/google/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        to: recipients,
        subject: emailSubject,
        text: emailText,
      }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok)
      return toast.error(body.error || 'Não foi possível enviar o e-mail.');
    toast.success('E-mail enviado pelo Gmail.');
    setEmailSubject('');
    setEmailText('');
    await load();
  }

  async function createTask(message: EmailMessage) {
    setSaving(`task:${message.id}`);
    const response = await fetch(
      `/api/integrations/google/emails/${message.id}/task`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }
    );
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok)
      return toast.error(body.error || 'Não foi possível criar a tarefa.');
    toast.success('Tarefa comercial criada.');
    await load();
  }

  if (loading && !status) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="text-primary size-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="relative overflow-hidden rounded-3xl border border-white/10 bg-[linear-gradient(125deg,oklch(0.15_0.065_263),oklch(0.25_0.12_264))] px-6 py-7 text-white shadow-[0_28px_80px_-46px_oklch(0.08_0.06_263/0.9)] sm:px-8">
        <div className="pointer-events-none absolute -top-24 -right-20 size-64 rounded-full border border-white/10 shadow-[0_0_90px_oklch(0.62_0.22_264/0.24)]" />
        <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <p className="mb-2 text-[11px] font-semibold tracking-[0.18em] text-[oklch(0.82_0.12_82)] uppercase">
              DOMINA Avançado · Parte 4
            </p>
            <h1 className="text-3xl font-bold">
              E-mail, calendários e agendamento
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/68">
              Google, Microsoft 365 e reservas públicas unidos à Agenda e aos
              contatos do CRM.
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() => void load()}
            disabled={loading}
            className="border-white/15 bg-white/8 text-white hover:bg-white/14 hover:text-white"
          >
            <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} />{' '}
            Atualizar
          </Button>
        </div>
      </header>

      <div className="text-muted-foreground rounded-2xl border border-blue-500/20 bg-blue-500/5 px-5 py-4 text-sm leading-6">
        <p>
          O DOMINA usa os dados autorizados do Google somente para exibir e
          sincronizar e-mails e compromissos dentro do CRM. Não vendemos esses
          dados, não os usamos para publicidade e os tokens permanecem
          criptografados no servidor. Você pode desconectar a conta a qualquer
          momento.
        </p>
        <div className="mt-2 flex flex-wrap gap-4 text-xs font-semibold">
          <Link className="text-primary hover:underline" href="/privacidade">
            Política de Privacidade
          </Link>
          <Link className="text-primary hover:underline" href="/termos">
            Termos de Uso
          </Link>
          <Link
            className="text-primary hover:underline"
            href="/exclusao-de-dados"
          >
            Exclusão de dados
          </Link>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.05fr_0.95fr]">
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="text-primary size-5" /> Conta Google
                </CardTitle>
                <CardDescription>
                  Tokens criptografados e usados somente no servidor.
                </CardDescription>
              </div>
              <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                {connectionTone}
              </span>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {status?.connected ? (
              <>
                <div className="bg-muted/35 rounded-2xl border p-4">
                  <p className="font-semibold">
                    {status.displayName || status.email}
                  </p>
                  <p className="text-muted-foreground text-sm">
                    {status.email}
                  </p>
                  <p className="text-muted-foreground mt-2 text-xs">
                    Última sincronização: {formatDate(status.lastSyncedAt)}
                  </p>
                </div>
                <div className="space-y-2">
                  <Label>Calendário principal</Label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <select
                      className="analytics-input flex-1"
                      value={selectedCalendar}
                      onChange={(event) =>
                        setSelectedCalendar(event.target.value)
                      }
                    >
                      {calendars.map((calendar) => (
                        <option key={calendar.id} value={calendar.id}>
                          {calendar.name}
                          {calendar.primary ? ' · principal' : ''}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="outline"
                      onClick={() => void selectCalendar()}
                      disabled={saving === 'calendar'}
                    >
                      {saving === 'calendar' ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="size-4" />
                      )}{' '}
                      Salvar
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    onClick={() => void syncNow()}
                    disabled={saving === 'sync'}
                  >
                    {saving === 'sync' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <RefreshCw className="size-4" />
                    )}{' '}
                    Sincronizar agora
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void disconnect()}
                    disabled={saving === 'disconnect'}
                  >
                    <Unplug className="size-4" /> Desconectar
                  </Button>
                </div>
              </>
            ) : (
              <div className="rounded-2xl border border-dashed p-6 text-center">
                <Link2 className="text-primary mx-auto size-8" />
                <p className="mt-3 font-semibold">
                  Conecte Gmail e Google Calendar
                </p>
                <p className="text-muted-foreground mt-1 text-sm">
                  A autorização acontece no Google. O DOMINA nunca recebe sua
                  senha.
                </p>
                {status?.configured ? (
                  <Button
                    className="mt-4"
                    render={<a href="/api/integrations/google/connect" />}
                  >
                    <ExternalLink className="size-4" /> Conectar com Google
                  </Button>
                ) : (
                  <p className="mt-4 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
                    O aplicativo Google ainda precisa das credenciais OAuth da
                    homologação.
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarClock className="text-primary size-5" /> Agendamento
              público
            </CardTitle>
            <CardDescription>
              Crie um link com disponibilidade, conflitos e fuso horário.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Nome da reunião</Label>
              <Input
                value={bookingName}
                onChange={(event) => setBookingName(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Descrição</Label>
              <Textarea
                value={bookingDescription}
                onChange={(event) => setBookingDescription(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Duração em minutos</Label>
              <Input
                type="number"
                min="5"
                max="480"
                value={bookingDuration}
                onChange={(event) => setBookingDuration(event.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Horário inicial</Label>
                <Input
                  type="time"
                  value={bookingStart}
                  onChange={(event) => setBookingStart(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Horário final</Label>
                <Input
                  type="time"
                  value={bookingEnd}
                  onChange={(event) => setBookingEnd(event.target.value)}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Dias disponíveis</Label>
              <div className="flex flex-wrap gap-2">
                {[
                  [1, 'Seg'],
                  [2, 'Ter'],
                  [3, 'Qua'],
                  [4, 'Qui'],
                  [5, 'Sex'],
                  [6, 'Sáb'],
                  [0, 'Dom'],
                ].map(([value, label]) => {
                  const weekday = Number(value);
                  const selected = bookingWeekdays.includes(weekday);
                  return (
                    <button
                      key={weekday}
                      type="button"
                      onClick={() =>
                        setBookingWeekdays((current) =>
                          selected
                            ? current.filter((day) => day !== weekday)
                            : [...current, weekday]
                        )
                      }
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${selected ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-2">
                <Label>Antecedência (min)</Label>
                <Input
                  type="number"
                  min="0"
                  value={bookingNotice}
                  onChange={(event) => setBookingNotice(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Intervalo (min)</Label>
                <Input
                  type="number"
                  min="0"
                  max="240"
                  value={bookingBuffer}
                  onChange={(event) => setBookingBuffer(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Janela (dias)</Label>
                <Input
                  type="number"
                  min="1"
                  max="365"
                  value={bookingWindow}
                  onChange={(event) => setBookingWindow(event.target.value)}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Fuso horário</Label>
              <Input
                value={bookingTimezone}
                onChange={(event) => setBookingTimezone(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Calendário da reserva</Label>
              <select
                className="analytics-input w-full"
                value={bookingCalendarProvider}
                onChange={(event) =>
                  setBookingCalendarProvider(
                    event.target.value as 'google' | 'microsoft' | 'none'
                  )
                }
              >
                <option value="google">Google Calendar principal</option>
                <option value="microsoft">Outlook Calendar principal</option>
                <option value="none">Somente Agenda DOMINA</option>
              </select>
              <p className="text-muted-foreground text-xs">
                Se o provedor ainda não estiver conectado, a reserva permanece
                segura somente na Agenda do DOMINA.
              </p>
            </div>
            <div className="space-y-2">
              <Label>Mensagem de confirmação</Label>
              <Input
                value={bookingConfirmation}
                onChange={(event) => setBookingConfirmation(event.target.value)}
              />
            </div>
            <Button
              onClick={() => void createBookingType()}
              disabled={saving === 'booking'}
            >
              {saving === 'booking' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CalendarClock className="size-4" />
              )}{' '}
              Criar página pública
            </Button>
            <div className="space-y-2">
              {bookingTypes.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 rounded-xl border p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {item.name}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {item.duration_minutes} min ·{' '}
                      {item.is_active ? 'Ativo' : 'Pausado'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={saving === `booking:${item.id}`}
                    onClick={() => void toggleBookingType(item)}
                  >
                    {item.is_active ? 'Pausar' : 'Ativar'}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    onClick={() => void copyLink(item.publicUrl)}
                  >
                    <Copy className="size-4" />
                    <span className="sr-only">Copiar link</span>
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    render={
                      <a
                        href={item.publicUrl}
                        target="_blank"
                        rel="noreferrer"
                      />
                    }
                  >
                    <ExternalLink className="size-4" />
                    <span className="sr-only">Abrir</span>
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-[0.85fr_1.15fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Send className="text-primary size-5" /> Enviar pelo Gmail
            </CardTitle>
            <CardDescription>
              O envio sai da conta conectada e entra no histórico do contato.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <Label>Destinatários</Label>
              <Input
                placeholder="cliente@empresa.com"
                value={emailTo}
                onChange={(event) => setEmailTo(event.target.value)}
                disabled={!status?.connected}
              />
            </div>
            <div className="space-y-2">
              <Label>Assunto</Label>
              <Input
                value={emailSubject}
                onChange={(event) => setEmailSubject(event.target.value)}
                disabled={!status?.connected}
              />
            </div>
            <div className="space-y-2">
              <Label>Mensagem</Label>
              <Textarea
                className="min-h-36"
                value={emailText}
                onChange={(event) => setEmailText(event.target.value)}
                disabled={!status?.connected}
              />
            </div>
            <Button
              onClick={() => void sendEmail()}
              disabled={!status?.connected || saving === 'email'}
            >
              {saving === 'email' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}{' '}
              Enviar e-mail
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Mail className="text-primary size-5" /> Histórico recente
            </CardTitle>
            <CardDescription>
              E-mails associados automaticamente quando o endereço coincide com
              um contato.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {messages.length ? (
                messages.map((message) => (
                  <div
                    key={message.id}
                    className="flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="bg-muted rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase">
                          {message.direction === 'inbound'
                            ? 'Recebido'
                            : 'Enviado'}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {formatDate(message.sent_at)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm font-semibold">
                        {message.subject || 'Sem assunto'}
                      </p>
                      <p className="text-muted-foreground truncate text-xs">
                        {message.from_name ||
                          message.from_email ||
                          message.to_emails.join(', ')}
                      </p>
                    </div>
                    {message.contact_id ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          Boolean(message.sales_task_id) ||
                          saving === `task:${message.id}`
                        }
                        onClick={() => void createTask(message)}
                      >
                        {saving === `task:${message.id}` ? (
                          <Loader2 className="size-4 animate-spin" />
                        ) : (
                          <CalendarClock className="size-4" />
                        )}
                        {message.sales_task_id
                          ? 'Tarefa criada'
                          : 'Criar tarefa'}
                      </Button>
                    ) : (
                      <span className="text-muted-foreground text-xs">
                        Sem contato associado
                      </span>
                    )}
                  </div>
                ))
              ) : (
                <div className="text-muted-foreground rounded-xl border border-dashed p-8 text-center text-sm">
                  Nenhum e-mail sincronizado ainda.
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <MicrosoftIntegrationsPanel />
    </div>
  );
}
