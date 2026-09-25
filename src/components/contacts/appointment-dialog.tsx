'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarPlus, Loader2, Search, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import type {
  Contact,
  ContactAppointment,
  ContactAppointmentKind,
  Deal,
  Profile,
} from '@/types';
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
import { Textarea } from '@/components/ui/textarea';
import { normalizePhoneSearch } from '@/lib/appointments/calendar';

interface AppointmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contactId?: string | null;
  contactLabel?: string | null;
  dealId?: string | null;
  appointment?: ContactAppointment | null;
  initialDate?: string;
  initialTime?: string;
  onCreated: () => void | Promise<void>;
}

type ContactOption = Pick<Contact, 'id' | 'name' | 'phone' | 'company'>;
type DealOption = Pick<Deal, 'id' | 'title'>;

const KIND_LABELS: Record<ContactAppointmentKind, string> = {
  call: 'Ligação',
  meeting: 'Reunião',
  follow_up: 'Retorno',
  other: 'Outro compromisso',
};

function localDate(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function tomorrowDate(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return localDate(date);
}

function localTime(date: Date): string {
  return [
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
  ].join(':');
}

export function AppointmentDialog({
  open,
  onOpenChange,
  contactId,
  contactLabel,
  dealId,
  appointment,
  initialDate,
  initialTime,
  onCreated,
}: AppointmentDialogProps) {
  const supabase = createClient();
  const { accountId, user } = useAuth();
  const [kind, setKind] = useState<ContactAppointmentKind>('call');
  const [title, setTitle] = useState('Ligação');
  const [date, setDate] = useState(tomorrowDate);
  const [time, setTime] = useState('09:00');
  const [details, setDetails] = useState('');
  const [selectedContactId, setSelectedContactId] = useState(contactId ?? '');
  const [selectedContact, setSelectedContact] = useState<ContactOption | null>(
    null
  );
  const [contactSearch, setContactSearch] = useState('');
  const [contactOptions, setContactOptions] = useState<ContactOption[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [selectedDealId, setSelectedDealId] = useState(dealId ?? '');
  const [dealOptions, setDealOptions] = useState<DealOption[]>([]);
  const [responsibleUserId, setResponsibleUserId] = useState(user?.id ?? '');
  const [profiles, setProfiles] = useState<
    Pick<Profile, 'user_id' | 'full_name'>[]
  >([]);
  const [saving, setSaving] = useState(false);

  const fixedContact = !!contactId;
  const fixedDeal = !!dealId;

  const resetForm = useCallback(() => {
    setKind('call');
    setTitle('Ligação');
    setDate(initialDate || tomorrowDate());
    setTime(initialTime || '09:00');
    setDetails('');
    setSelectedContactId(contactId ?? '');
    setSelectedContact(null);
    setContactSearch('');
    setContactOptions([]);
    setSelectedDealId(dealId ?? '');
    setDealOptions([]);
    setResponsibleUserId(user?.id ?? '');
  }, [contactId, dealId, initialDate, initialTime, user?.id]);

  useEffect(() => {
    if (!open) return;
    if (appointment) {
      const scheduled = new Date(appointment.scheduled_at);
      // The editor must reset from the selected row whenever a different
      // appointment is opened. These updates intentionally mirror props.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setKind(appointment.kind);
      setTitle(appointment.title);
      setDate(localDate(scheduled));
      setTime(localTime(scheduled));
      setDetails(appointment.details ?? '');
      setSelectedContactId(appointment.contact_id);
      setSelectedDealId(appointment.deal_id ?? '');
      setResponsibleUserId(appointment.user_id);
      return;
    }
    resetForm();
  }, [appointment, open, resetForm]);

  useEffect(() => {
    if (!open || !accountId) return;
    let cancelled = false;
    void supabase
      .from('profiles')
      .select('user_id, full_name')
      .eq('account_id', accountId)
      .order('full_name')
      .then(({ data }) => {
        if (!cancelled) {
          setProfiles((data ?? []) as Pick<Profile, 'user_id' | 'full_name'>[]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, open, supabase]);

  useEffect(() => {
    if (!open || fixedContact || selectedContactId) return;
    const timer = window.setTimeout(async () => {
      setLoadingContacts(true);
      const term = contactSearch.trim();
      let query = supabase
        .from('contacts')
        .select('id, name, phone, company')
        .order('updated_at', { ascending: false })
        .limit(20);

      if (term) {
        const safeTerm = term.replace(/[,%()]/g, ' ').trim();
        const phoneTerm = normalizePhoneSearch(term);
        const filters = [`name.ilike.%${safeTerm}%`];
        if (phoneTerm) filters.push(`phone.ilike.%${phoneTerm}%`);
        query = query.or(filters.join(','));
      }

      const { data, error } = await query;
      if (!error) setContactOptions((data ?? []) as ContactOption[]);
      setLoadingContacts(false);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [contactSearch, fixedContact, open, selectedContactId, supabase]);

  useEffect(() => {
    if (!open || !selectedContactId || fixedDeal) return;
    let cancelled = false;
    void supabase
      .from('deals')
      .select('id, title')
      .eq('contact_id', selectedContactId)
      .order('updated_at', { ascending: false })
      .limit(30)
      .then(({ data }) => {
        if (!cancelled) setDealOptions((data ?? []) as DealOption[]);
      });
    return () => {
      cancelled = true;
    };
  }, [fixedDeal, open, selectedContactId, supabase]);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) resetForm();
    onOpenChange(nextOpen);
  }

  function handleKindChange(nextKind: ContactAppointmentKind) {
    setKind(nextKind);
    if (!appointment || title === KIND_LABELS[kind]) {
      setTitle(KIND_LABELS[nextKind]);
    }
  }

  async function handleSave() {
    const targetContactId = contactId || selectedContactId;
    if (!targetContactId) {
      toast.error('Selecione o contato ou lead do agendamento');
      return;
    }
    if (!title.trim() || !date || !time) {
      toast.error('Informe o assunto, a data e o horário');
      return;
    }
    if (!accountId) {
      toast.error('Sua conta ainda não foi carregada');
      return;
    }

    const scheduledAt = new Date(`${date}T${time}:00`);
    if (Number.isNaN(scheduledAt.getTime())) {
      toast.error('Data ou horário inválido');
      return;
    }

    setSaving(true);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      toast.error('Você precisa estar autenticado');
      setSaving(false);
      return;
    }

    const timezone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Fortaleza';
    const values = {
      contact_id: targetContactId,
      deal_id: dealId || selectedDealId || null,
      kind,
      title: title.trim(),
      scheduled_at: scheduledAt.toISOString(),
      timezone,
      details: details.trim() || null,
      status: 'scheduled' as const,
      user_id: responsibleUserId || user.id,
    };

    const { error } = appointment
      ? await supabase
          .from('contact_appointments')
          .update(values)
          .eq('id', appointment.id)
      : await supabase.from('contact_appointments').insert({
          ...values,
          account_id: accountId,
        });

    setSaving(false);
    if (error) {
      toast.error(
        appointment
          ? 'Não foi possível atualizar o agendamento'
          : 'Não foi possível criar o agendamento'
      );
      return;
    }

    await onCreated();
    toast.success(
      appointment
        ? 'Agendamento atualizado e registrado nas notas'
        : 'Agendamento criado e registrado nas notas'
    );
    handleOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="bg-popover text-popover-foreground sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarPlus className="text-primary size-5" />
            {appointment ? 'Editar agendamento' : 'Novo agendamento'}
          </DialogTitle>
          <DialogDescription>
            Toda alteração fica registrada automaticamente no histórico de notas
            do contato.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[68vh] space-y-4 overflow-y-auto py-2 pr-1">
          {fixedContact || appointment ? (
            <div className="space-y-2">
              <Label>Contato ou lead</Label>
              <div className="border-border bg-muted/40 flex items-center gap-2 rounded-lg border px-3 py-2">
                <UserRound className="text-primary size-4 shrink-0" />
                <span className="truncate text-sm font-medium">
                  {contactLabel || 'Contato vinculado'}
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <Label>Contato ou lead</Label>
              {selectedContact ? (
                <div className="border-primary/30 bg-primary/5 flex items-center gap-2 rounded-lg border px-3 py-2">
                  <UserRound className="text-primary size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {selectedContact.name || selectedContact.phone}
                    </p>
                    <p className="text-muted-foreground truncate text-xs">
                      {selectedContact.phone}
                      {selectedContact.company
                        ? ` · ${selectedContact.company}`
                        : ''}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSelectedContact(null);
                      setSelectedContactId('');
                      setSelectedDealId('');
                    }}
                  >
                    Trocar
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                    <Input
                      value={contactSearch}
                      onChange={(event) => setContactSearch(event.target.value)}
                      placeholder="Buscar por nome ou telefone..."
                      className="pl-8"
                    />
                  </div>
                  <div className="border-border max-h-36 overflow-y-auto rounded-lg border">
                    {loadingContacts ? (
                      <div className="flex h-20 items-center justify-center">
                        <Loader2 className="text-primary size-4 animate-spin" />
                      </div>
                    ) : contactOptions.length === 0 ? (
                      <p className="text-muted-foreground px-3 py-4 text-center text-xs">
                        Nenhum contato encontrado.
                      </p>
                    ) : (
                      contactOptions.map((contact) => (
                        <button
                          key={contact.id}
                          type="button"
                          onClick={() => {
                            setSelectedContact(contact);
                            setSelectedContactId(contact.id);
                          }}
                          className="border-border hover:bg-muted/60 flex w-full items-center gap-2 border-b px-3 py-2 text-left last:border-b-0"
                        >
                          <UserRound className="text-muted-foreground size-4 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {contact.name || contact.phone}
                            </span>
                            <span className="text-muted-foreground block truncate text-xs">
                              {contact.phone}
                            </span>
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {!fixedDeal && selectedContactId && dealOptions.length > 0 ? (
            <div className="space-y-2">
              <Label>Negócio vinculado (opcional)</Label>
              <select
                value={selectedDealId}
                onChange={(event) => setSelectedDealId(event.target.value)}
                className="border-border bg-muted text-foreground focus:border-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none"
              >
                <option value="">Sem negócio vinculado</option>
                {dealOptions.map((dealOption) => (
                  <option key={dealOption.id} value={dealOption.id}>
                    {dealOption.title}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="space-y-2">
            <Label>Responsável</Label>
            <select
              value={responsibleUserId || user?.id || ''}
              onChange={(event) => setResponsibleUserId(event.target.value)}
              className="border-border bg-muted text-foreground focus:border-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none"
            >
              {profiles.map((profile) => (
                <option key={profile.user_id} value={profile.user_id}>
                  {profile.full_name || 'Usuário'}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label>Tipo</Label>
            <select
              value={kind}
              onChange={(event) =>
                handleKindChange(event.target.value as ContactAppointmentKind)
              }
              className="border-border bg-muted text-foreground focus:border-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none"
            >
              {Object.entries(KIND_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label>Assunto</Label>
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Ex.: Ligação de acompanhamento"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Data</Label>
              <Input
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Horário</Label>
              <Input
                type="time"
                value={time}
                onChange={(event) => setTime(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Detalhes (opcional)</Label>
            <Textarea
              value={details}
              onChange={(event) => setDetails(event.target.value)}
              placeholder="Pauta, telefone alternativo ou orientação para o atendimento..."
              className="min-h-20 resize-none"
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={handleSave}
            disabled={saving || !title.trim() || !date || !time}
          >
            {saving ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CalendarPlus className="size-4" />
            )}
            {appointment ? 'Salvar alterações' : 'Criar agendamento'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
