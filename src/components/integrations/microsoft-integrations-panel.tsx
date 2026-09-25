'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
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

interface MicrosoftStatus {
  configured: boolean;
  connected: boolean;
  status: string;
  email: string | null;
  displayName: string | null;
  lastSyncedAt: string | null;
  lastErrorCode: string | null;
}

interface CalendarOption {
  id: string;
  name: string;
  primary: boolean;
}

interface EmailMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  from_email: string | null;
  from_name: string | null;
  to_emails: string[];
  subject: string | null;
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

export function MicrosoftIntegrationsPanel() {
  const [status, setStatus] = useState<MicrosoftStatus | null>(null);
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [selectedCalendar, setSelectedCalendar] = useState('');
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailText, setEmailText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const statusResponse = await fetch('/api/integrations/microsoft/status', {
        cache: 'no-store',
      });
      const statusBody = await statusResponse.json();
      if (!statusResponse.ok) {
        throw new Error(statusBody.error || 'Falha ao carregar o Outlook.');
      }
      setStatus(statusBody.microsoft);
      const emailResponse = await fetch(
        '/api/integrations/microsoft/emails?limit=20',
        { cache: 'no-store' }
      );
      if (emailResponse.ok) {
        const body = await emailResponse.json();
        setMessages(body.messages ?? []);
      }
      if (statusBody.microsoft.connected) {
        const calendarResponse = await fetch(
          '/api/integrations/microsoft/calendars',
          { cache: 'no-store' }
        );
        if (calendarResponse.ok) {
          const body = await calendarResponse.json();
          setCalendars(body.calendars ?? []);
          setSelectedCalendar(body.selectedCalendarId ?? '');
        }
      } else {
        setCalendars([]);
        setMessages([]);
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao carregar o Outlook.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const connectionTone = useMemo(() => {
    if (!status?.configured) return 'Aguardando credenciais';
    if (status.connected) return 'Conectado com segurança';
    if (status.status === 'error') return 'Reconexão necessária';
    return 'Pronto para conectar';
  }, [status]);

  async function action(path: string, key: string, success: string) {
    setSaving(key);
    const response = await fetch(path, { method: 'POST' });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok) {
      toast.error(body.error || 'Não foi possível concluir a ação.');
      return;
    }
    toast.success(success);
    await load();
  }

  async function selectCalendar() {
    setSaving('calendar');
    const response = await fetch('/api/integrations/microsoft/calendars', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ calendarId: selectedCalendar }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok) {
      return toast.error(body.error || 'Não foi possível salvar o calendário.');
    }
    toast.success('Calendário do Outlook atualizado.');
    await load();
  }

  async function disconnect() {
    if (
      !window.confirm(
        'Desconectar a Microsoft desta conta? Os dados sincronizados serão preservados.'
      )
    ) {
      return;
    }
    await action(
      '/api/integrations/microsoft/disconnect',
      'disconnect',
      'Conta Microsoft desconectada.'
    );
  }

  async function sendEmail() {
    setSaving('email');
    const response = await fetch('/api/integrations/microsoft/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        to: emailTo
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
        subject: emailSubject,
        text: emailText,
      }),
    });
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok) {
      return toast.error(body.error || 'Não foi possível enviar o e-mail.');
    }
    toast.success('E-mail enviado pelo Outlook.');
    setEmailSubject('');
    setEmailText('');
    await load();
  }

  async function createTask(message: EmailMessage) {
    setSaving(`task:${message.id}`);
    const response = await fetch(
      `/api/integrations/microsoft/emails/${message.id}/task`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }
    );
    const body = await response.json().catch(() => ({}));
    setSaving(null);
    if (!response.ok) {
      return toast.error(body.error || 'Não foi possível criar a tarefa.');
    }
    toast.success('Tarefa comercial criada.');
    await load();
  }

  if (loading && !status) {
    return (
      <div className="flex h-40 items-center justify-center rounded-2xl border">
        <Loader2 className="text-primary size-6 animate-spin" />
      </div>
    );
  }

  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-primary text-xs font-semibold tracking-[0.16em] uppercase">
            Outlook · implantação posterior ao Google
          </p>
          <h2 className="mt-1 text-2xl font-bold">Microsoft 365</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            E-mail e calendário usam um conector independente, sem misturar
            tokens ou eventos do Google.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} />
          Atualizar
        </Button>
      </div>

      <div className="grid gap-5 xl:grid-cols-[0.9fr_1.1fr]">
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="text-primary size-5" /> Conta
                  Microsoft
                </CardTitle>
                <CardDescription>
                  OAuth Microsoft Graph com tokens criptografados no servidor.
                </CardDescription>
              </div>
              <span className="rounded-full border border-blue-500/25 bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300">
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
                  <div className="flex gap-2">
                    <select
                      className="analytics-input min-w-0 flex-1"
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
                      disabled={!selectedCalendar || saving === 'calendar'}
                    >
                      <CheckCircle2 className="size-4" /> Salvar
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    onClick={() =>
                      void action(
                        '/api/integrations/microsoft/sync',
                        'sync',
                        'Sincronização Microsoft colocada na fila.'
                      )
                    }
                    disabled={saving === 'sync'}
                  >
                    <RefreshCw className="size-4" /> Sincronizar agora
                  </Button>
                  <Button variant="outline" onClick={() => void disconnect()}>
                    <Unplug className="size-4" /> Desconectar
                  </Button>
                </div>
              </>
            ) : (
              <div className="rounded-2xl border border-dashed p-6 text-center">
                <Link2 className="text-primary mx-auto size-8" />
                <p className="mt-3 font-semibold">Conecte Outlook e Calendar</p>
                <p className="text-muted-foreground mt-1 text-sm">
                  O DOMINA nunca recebe sua senha Microsoft.
                </p>
                {status?.configured ? (
                  <Button
                    className="mt-4"
                    render={<a href="/api/integrations/microsoft/connect" />}
                  >
                    <ExternalLink className="size-4" /> Conectar Microsoft
                  </Button>
                ) : (
                  <p className="mt-4 rounded-xl bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
                    Código concluído. A ativação aguarda o cadastro OAuth da
                    Microsoft para homologação.
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Send className="text-primary size-5" /> Enviar pelo Outlook
            </CardTitle>
            <CardDescription>
              O envio e o histórico ficam associados ao mesmo conector.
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
                className="min-h-28"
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
              )}
              Enviar e-mail
            </Button>
          </CardContent>
        </Card>
      </div>

      {status?.connected ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Mail className="text-primary size-5" /> Histórico do Outlook
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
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
                      <CalendarClock className="size-4" />
                      {message.sales_task_id ? 'Tarefa criada' : 'Criar tarefa'}
                    </Button>
                  ) : null}
                </div>
              ))
            ) : (
              <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
                Nenhum e-mail sincronizado ainda.
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}
    </section>
  );
}
