'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { OFFICIAL_DESIGN } from '@/lib/ui/official-design';
import { CURRENCIES } from '@/lib/currency';
import type {
  Contact,
  ContactNote,
  Conversation,
  Deal,
  DealOutcomeType,
  DealStatus,
  Message,
  PipelineStage,
  Profile,
} from '@/types';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Check,
  X,
  Target,
  RotateCcw,
  Trash2,
  MessageSquare,
  CalendarPlus,
  StickyNote,
  DollarSign,
  Loader2,
  Shuffle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  BRAZIL_STATES,
  normalizeCity,
  normalizeStateCode,
} from '@/lib/contacts/location';
import { DealOutcomeDialog } from '@/components/pipelines/deal-outcome-dialog';
import { fetchPagedRows } from '@/lib/supabase/fetch-paged';
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe';
import { AppointmentDialog } from '@/components/contacts/appointment-dialog';
import { upsertDealFinancial } from '@/lib/deals/financials';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  chronologicalRecentMessages,
  LINKED_CONVERSATION_PREVIEW_LIMIT,
  messagePreviewText,
} from '@/lib/inbox/conversation-preview';

interface DealFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deal?: Deal | null;
  pipelineId: string;
  stages: PipelineStage[];
  defaultStageId?: string;
  onSaved: () => void;
}

export function DealForm({
  open,
  onOpenChange,
  deal,
  pipelineId,
  stages,
  defaultStageId,
  onSaved,
}: DealFormProps) {
  const supabase = createClient();
  const { accountId, defaultCurrency, canEditSettings, hasAdvancedFeature } =
    useAuth();
  const designPilot = OFFICIAL_DESIGN;
  const hasSalesActions = hasAdvancedFeature('sales_actions');

  const [title, setTitle] = useState('');
  const [value, setValue] = useState('');
  const [currency, setCurrency] = useState(defaultCurrency);
  const [contactId, setContactId] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [stageId, setStageId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [newNote, setNewNote] = useState('');
  const [contactNotes, setContactNotes] = useState<ContactNote[]>([]);
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('');

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactSearch, setContactSearch] = useState('');
  const [contactSearchError, setContactSearchError] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [linkedConversation, setLinkedConversation] =
    useState<Conversation | null>(null);
  const [linkedMessages, setLinkedMessages] = useState<Message[]>([]);
  const [linkedConversationLoading, setLinkedConversationLoading] =
    useState(false);
  const [linkedConversationTargetKey, setLinkedConversationTargetKey] =
    useState('');

  const [saving, setSaving] = useState(false);
  const [statusAction, setStatusAction] = useState<DealStatus | null>(null);
  const [eventPaymentStageId, setEventPaymentStageId] = useState<string | null>(
    null
  );
  const [isEventDeal, setIsEventDeal] = useState(false);
  const [showPaymentConfirmation, setShowPaymentConfirmation] = useState(false);
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'pix' | 'card' | 'other'>(
    'pix'
  );
  const [paymentAmount, setPaymentAmount] = useState('');
  const [ticketQuantity, setTicketQuantity] = useState('1');
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [outcomeAction, setOutcomeAction] = useState<DealOutcomeType | null>(
    null
  );
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [appointmentOpen, setAppointmentOpen] = useState(false);
  const [distributing, setDistributing] = useState(false);

  async function distributeRoundRobin() {
    if (!deal?.id) return;
    setDistributing(true);
    const response = await fetch(`/api/sales/deals/${deal.id}/round-robin`, {
      method: 'POST',
    });
    const body = await response.json().catch(() => ({}));
    setDistributing(false);
    if (!response.ok) {
      toast.error(body.error ?? 'Não foi possível distribuir o negócio.');
      return;
    }
    setAssignedTo(body.assigned_to);
    toast.success('Responsável definido por distribuição round-robin.');
  }

  const selectedContact =
    contacts.find((contact) => contact.id === contactId) ??
    (deal?.contact_id === contactId ? deal.contact : undefined);

  // Reset the form fields every time the sheet opens or its input props change.
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setShowPaymentConfirmation(false);
    setPaymentReference('');
    setPaymentAmount('');
    setTicketQuantity('1');
    if (deal) {
      setTitle(deal.title);
      setValue(String(deal.value ?? ''));
      setCurrency(deal.currency || defaultCurrency);
      // contact_id is nullable when the contact has been deleted
      // (migration 004: ON DELETE SET NULL). "" means "no selection".
      setContactId(deal.contact_id ?? '');
      setNewContactName('');
      setNewContactPhone('');
      setStageId(deal.stage_id);
      setAssignedTo(deal.assigned_to ?? '');
      setExpectedCloseDate(deal.expected_close_date ?? '');
      setNewNote('');
      setCity(deal.contact?.city ?? '');
      setStateCode(deal.contact?.state_code ?? '');
    } else {
      setTitle('');
      setValue('');
      setCurrency(defaultCurrency);
      setContactId('');
      setNewContactName('');
      setNewContactPhone('');
      setStageId(defaultStageId || stages[0]?.id || '');
      setAssignedTo('');
      setExpectedCloseDate('');
      setNewNote('');
      setCity('');
      setStateCode('');
    }
  }, [open, deal, defaultStageId, stages, defaultCurrency]);

  useEffect(() => {
    if (!open || !deal || !accountId) {
      setIsEventDeal(false);
      setEventPaymentStageId(null);
      return;
    }
    let cancelled = false;
    void supabase
      .from('event_sales_operations')
      .select('stage_ids')
      .eq('account_id', accountId)
      .eq('pipeline_id', pipelineId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        setIsEventDeal(Boolean(data));
        const ids = data?.stage_ids as Record<string, string> | undefined;
        setEventPaymentStageId(ids?.payment_pending ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, deal, accountId, pipelineId, supabase]);

  // The pilot searches contacts in small pages instead of downloading the
  // entire account whenever a deal is opened. Classic keeps its current flow.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const profilesRequest = supabase.from('profiles').select('*').order('full_name');
      const contactsRequest = designPilot
        ? Promise.resolve(null)
        : fetchPagedRows((from, to) =>
            supabase
              .from('contacts')
              .select('*')
              .order('name')
              .order('id')
              .range(from, to)
          );
      const [p, contactRows] = await Promise.all([profilesRequest, contactsRequest]);
      if (cancelled) return;
      setProfiles((p.data ?? []) as Profile[]);
      if (contactRows) setContacts(contactRows as Contact[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, supabase, designPilot]);

  useEffect(() => {
    if (!open || !designPilot || !accountId) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const term = contactSearch.trim().replace(/[%_]/g, '');
      const base = () => supabase
        .from('contacts')
        .select('id, account_id, name, phone, city, state_code')
        .eq('account_id', accountId);
      const nameQuery = base()
        .ilike('name', `%${term}%`)
        .order('name')
        .limit(30);
      const digits = term.replace(/\D/g, '');
      const [names, phones] = await Promise.all([
        nameQuery,
        digits.length >= 3
          ? base().ilike('phone', `%${digits}%`).order('name').limit(30)
          : Promise.resolve({ data: [] }),
      ]);
      if (cancelled) return;
      if (names.error || ('error' in phones && phones.error)) {
        setContactSearchError(true);
        return;
      }
      setContactSearchError(false);
      const found = new Map<string, Contact>();
      for (const row of [...(names.data ?? []), ...(phones.data ?? [])]) {
        found.set(row.id, row as Contact);
      }
      setContacts((current) => {
        const selected = current.find((item) => item.id === contactId)
          ?? (deal?.contact_id === contactId ? deal.contact : undefined);
        if (selected?.account_id === accountId) found.set(selected.id, selected);
        return [...found.values()];
      });
    }, contactSearch.trim() ? 250 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, designPilot, accountId, contactSearch, contactId, deal, supabase]);

  // Fetch the conversation explicitly linked to the deal. Older/manual deals
  // may not have conversation_id, so they fall back to the contact's newest
  // conversation. Only four messages are loaded for the lightweight preview.
  // Clearing on no-selection is sync with prop state; the populated
  // case runs setLinkedConversation inside the async fetch callback.
  useEffect(() => {
    if (!open || !contactId) return;
    let cancelled = false;
    const targetKey = deal?.id ?? contactId;
    (async () => {
      setLinkedConversation(null);
      setLinkedMessages([]);
      setLinkedConversationLoading(true);
      setLinkedConversationTargetKey('');

      let conversationQuery = supabase.from('conversations').select('*');
      conversationQuery = deal?.conversation_id
        ? conversationQuery.eq('id', deal.conversation_id)
        : conversationQuery
            .eq('contact_id', contactId)
            .order('last_message_at', { ascending: false })
            .limit(1);

      const { data, error } = await conversationQuery.maybeSingle();
      if (cancelled) return;
      if (error) {
        setLinkedConversationLoading(false);
        return;
      }
      const conversation = (data as Conversation | null) ?? null;
      setLinkedConversation(conversation);

      if (conversation) {
        const { data: messages } = await supabase
          .from('messages')
          .select('*')
          .eq('conversation_id', conversation.id)
          .order('created_at', { ascending: false })
          .limit(LINKED_CONVERSATION_PREVIEW_LIMIT);
        if (cancelled) return;
        setLinkedMessages(
          chronologicalRecentMessages((messages ?? []) as Message[])
        );
      }

      if (!deal && conversation?.assigned_agent_id) {
        const { data: assignee } = await supabase
          .from('profiles')
          .select('id')
          .eq('user_id', conversation.assigned_agent_id)
          .eq('account_id', accountId)
          .maybeSingle();
        if (!cancelled && assignee?.id) setAssignedTo(assignee.id);
      }
      if (!cancelled) {
        setLinkedConversationTargetKey(targetKey);
        setLinkedConversationLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, contactId, deal, accountId, supabase]);

  const refreshNotes = async (targetContactId = contactId) => {
    if (!targetContactId) {
      setContactNotes([]);
      return;
    }
    const { data } = await supabase
      .from('contact_notes')
      .select('*')
      .eq('contact_id', targetContactId)
      .order('created_at', { ascending: false })
      .limit(5);
    setContactNotes((data ?? []) as ContactNote[]);
  };

  useEffect(() => {
    if (!open) return;
    void refreshNotes(contactId);
    // refreshNotes is intentionally scoped to the selected contact.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contactId]);

  async function handleAddNote() {
    if (!contactId || !newNote.trim() || !accountId) return;
    setSavingNote(true);
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      toast.error('Você precisa estar autenticado');
      setSavingNote(false);
      return;
    }

    const { error } = await supabase.from('contact_notes').insert({
      contact_id: contactId,
      account_id: accountId,
      user_id: user.id,
      note_text: newNote.trim(),
    });
    setSavingNote(false);
    if (error) {
      toast.error('Não foi possível adicionar a nota');
      return;
    }
    setNewNote('');
    await refreshNotes(contactId);
    onSaved();
    toast.success('Nota adicionada');
  }

  async function handleSave() {
    if (!title.trim() || !stageId) {
      toast.error('Título e etapa são obrigatórios');
      return;
    }
    if (!contactId && !newContactPhone.trim()) {
      toast.error('Selecione um contato ou informe o telefone');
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
    if (!accountId) {
      toast.error('Seu perfil não está vinculado a uma conta.');
      setSaving(false);
      return;
    }

    let resolvedContactId = contactId;
    let contactCreated = false;
    let contactReused = false;

    if (!resolvedContactId) {
      const phone = newContactPhone.trim();
      const existingContact = await findExistingContact(
        supabase,
        accountId,
        phone
      );

      if (existingContact) {
        resolvedContactId = existingContact.id;
        contactReused = true;
      } else {
        const { data: createdContact, error: createContactError } =
          await supabase
            .from('contacts')
            .insert({
              user_id: user.id,
              account_id: accountId,
              name: newContactName.trim() || title.trim(),
              phone,
              city: normalizeCity(city),
              state_code: normalizeStateCode(stateCode),
            })
            .select('id')
            .single();

        if (createContactError) {
          if (isUniqueViolation(createContactError)) {
            const racedContact = await findExistingContact(
              supabase,
              accountId,
              phone
            );
            if (racedContact) {
              resolvedContactId = racedContact.id;
              contactReused = true;
            }
          }

          if (!resolvedContactId) {
            toast.error('Não foi possível criar o contato');
            setSaving(false);
            return;
          }
        } else {
          resolvedContactId = createdContact.id;
          contactCreated = true;
        }
      }
    }

    const { error: contactError } = await supabase
      .from('contacts')
      .update({
        city: normalizeCity(city),
        state_code: normalizeStateCode(stateCode),
        updated_at: new Date().toISOString(),
      })
      .eq('id', resolvedContactId);
    if (contactError) {
      toast.error('Não foi possível atualizar a localização do contato');
      setSaving(false);
      return;
    }

    const payload = {
      title: title.trim(),
      value: 0,
      currency,
      contact_id: resolvedContactId,
      pipeline_id: pipelineId,
      stage_id: stageId,
      assigned_to: assignedTo || null,
      notes: deal?.notes ?? null,
      expected_close_date: expectedCloseDate || null,
    };

    let savedDealId = deal?.id ?? '';

    if (deal) {
      const { error } = await supabase
        .from('deals')
        .update(payload)
        .eq('id', deal.id);
      if (error) {
        toast.error('Não foi possível salvar o negócio');
        setSaving(false);
        return;
      }
    } else {
      const { data: createdDeal, error } = await supabase
        .from('deals')
        .insert({
          ...payload,
          user_id: user.id,
          account_id: accountId,
          status: 'open',
        })
        .select('id')
        .single();
      if (error) {
        toast.error('Não foi possível criar o negócio');
        setSaving(false);
        return;
      }
      savedDealId = createdDeal.id;
    }

    let financialFailed = false;
    if (canEditSettings) {
      try {
        await upsertDealFinancial(supabase, {
          dealId: savedDealId,
          accountId,
          value: parseFloat(value) || 0,
          currency,
        });
      } catch {
        financialFailed = true;
      }
    }

    let noteFailed = false;
    if (newNote.trim()) {
      const { error: noteError } = await supabase.from('contact_notes').insert({
        contact_id: resolvedContactId,
        account_id: accountId,
        user_id: user.id,
        note_text: newNote.trim(),
      });
      noteFailed = !!noteError;
    }

    setSaving(false);
    if (financialFailed || noteFailed) {
      const missing = [
        financialFailed ? 'o valor' : '',
        noteFailed ? 'a nota' : '',
      ].filter(Boolean);
      toast.warning(
        `Negócio salvo, mas não foi possível salvar ${missing.join(' e ')}`
      );
    } else {
      toast.success(
        deal
          ? 'Negócio atualizado'
          : contactCreated
            ? 'Contato e negócio criados'
            : contactReused
              ? 'Negócio criado e contato existente vinculado'
              : 'Negócio criado'
      );
    }
    onOpenChange(false);
    onSaved();
  }

  async function handleStatusChange(status: DealStatus) {
    if (!deal) return;
    setStatusAction(status);
    const { error } =
      status === 'open'
        ? await supabase.rpc('reopen_deal', { p_deal_id: deal.id })
        : await supabase.from('deals').update({ status }).eq('id', deal.id);
    setStatusAction(null);
    if (error) {
      toast.error('Não foi possível atualizar o status do negócio');
      return;
    }
    toast.success(
      status === 'won' ? 'Negócio marcado como ganho' : 'Negócio reaberto'
    );
    onOpenChange(false);
    onSaved();
  }

  async function confirmEventPayment() {
    if (!deal) return;
    setConfirmingPayment(true);
    try {
      const response = await fetch('/api/event-sales/payment/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deal_id: deal.id,
          payment_reference: paymentReference,
          payment_method: paymentMethod,
          confirmed_amount: Number(paymentAmount.replace(',', '.')),
          ticket_quantity: Number(ticketQuantity),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(result.error || 'Não foi possível confirmar o pagamento.');
        return;
      }
      toast.success('Pagamento confirmado e negócio marcado como comprado.');
      onOpenChange(false);
      onSaved();
    } finally {
      setConfirmingPayment(false);
    }
  }

  async function handleDelete() {
    if (!deal) return;
    setDeleting(true);
    const { error } = await supabase.from('deals').delete().eq('id', deal.id);
    setDeleting(false);
    if (error) {
      toast.error('Não foi possível excluir o negócio');
      return;
    }
    toast.success('Negócio excluído');
    setConfirmDelete(false);
    onOpenChange(false);
    onSaved();
  }

  return (
    <Sheet open={open} onOpenChange={(nextOpen) => {
      if (!nextOpen) setContactSearch('');
      onOpenChange(nextOpen);
    }}>
      <SheetContent
        side="right"
        className={designPilot
          ? 'domina-deal-sheet bg-popover border-border text-popover-foreground w-full p-0'
          : 'bg-popover border-border text-popover-foreground w-full p-0 sm:max-w-lg'}
      >
        <div className="flex h-full flex-col">
          <SheetHeader className="border-border/50 border-b px-5 py-4 pr-14">
            <SheetTitle className="text-popover-foreground">
              {deal && designPilot ? deal.title : deal ? 'Editar negócio' : 'Novo negócio'}
            </SheetTitle>
            {deal && designPilot && (
              <p className="text-muted-foreground text-xs">
                {stages.find((stage) => stage.id === deal.stage_id)?.name ?? 'Negócio'}
                {' · '}{deal.contact?.name || deal.contact?.phone || 'Contato não vinculado'}
              </p>
            )}
          </SheetHeader>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {deal?.event_sales_summary && (
              <section className="bg-primary/5 rounded-lg border p-3 text-sm">
                <h3 className="mb-2 font-semibold">
                  Resumo do atendimento · Fabi
                </h3>
                <p className="leading-relaxed whitespace-pre-wrap">
                  {deal.event_sales_summary}
                </p>
              </section>
            )}
            <div className="grid gap-2">
              <Label className="text-muted-foreground">Título</Label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Título do negócio"
                className="border-border bg-muted text-foreground"
              />
            </div>

            <div className="grid gap-2">
              <Label className="text-muted-foreground">
                Contato existente (opcional)
              </Label>
              {designPilot && (
                <Input
                  value={contactSearch}
                  onChange={(event) => setContactSearch(event.target.value)}
                  placeholder="Buscar por nome ou telefone"
                  aria-label="Buscar contato para vincular ao negócio"
                  className="border-border bg-muted text-foreground"
                />
              )}
              <select
                value={contactId}
                onChange={(e) => {
                  const nextContactId = e.target.value;
                  const selectedContact = contacts.find(
                    (contact) => contact.id === nextContactId
                  );
                  setContactId(nextContactId);
                  setCity(selectedContact?.city ?? '');
                  setStateCode(selectedContact?.state_code ?? '');
                }}
                className="border-border bg-muted text-foreground focus:border-primary focus:ring-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none focus:ring-1"
              >
                <option value="">Criar contato pelo telefone</option>
                {contactId && !contacts.some((contact) => contact.id === contactId) && selectedContact && (
                  <option value={contactId}>{selectedContact.name || selectedContact.phone}</option>
                )}
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name || c.phone}
                  </option>
                ))}
              </select>
              {designPilot && (
                <p className={contactSearchError ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}>
                  {contactSearchError
                    ? 'Não foi possível buscar contatos. Tente novamente.'
                    : contactSearch
                      ? `Até 30 resultados por busca. ${contacts.length} contato(s) exibido(s).`
                      : 'Digite para localizar um contato. A lista mostra os primeiros 30.'}
                </p>
              )}

              {contactId ? (
                <div className="grid gap-2">
                  <Label className="text-muted-foreground">Telefone</Label>
                  <Input
                    value={selectedContact?.phone ?? ''}
                    readOnly
                    placeholder="Telefone não informado"
                    className="border-border bg-muted text-foreground"
                  />
                </div>
              ) : (
                <div className="border-border/60 bg-muted/30 grid gap-3 rounded-lg border p-3">
                  <div className="grid gap-2">
                    <Label className="text-muted-foreground">
                      Nome do contato (opcional)
                    </Label>
                    <Input
                      value={newContactName}
                      onChange={(e) => setNewContactName(e.target.value)}
                      placeholder="Se vazio, usaremos o título do negócio"
                      className="border-border bg-muted text-foreground"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-muted-foreground">Telefone</Label>
                    <Input
                      value={newContactPhone}
                      onChange={(e) => setNewContactPhone(e.target.value)}
                      placeholder="Ex.: (79) 99999-9999"
                      inputMode="tel"
                      className="border-border bg-muted text-foreground"
                    />
                  </div>
                  <p className="text-muted-foreground text-xs">
                    Ao salvar, o contato será criado e vinculado à oportunidade.
                    Não é necessário conectar o WhatsApp.
                  </p>
                </div>
              )}

              {contactId &&
              linkedConversationLoading &&
              linkedConversationTargetKey !== (deal?.id ?? contactId) ? (
                <span className="text-muted-foreground mt-1 inline-flex items-center gap-1.5 self-start text-xs">
                  <Loader2 className="size-3 animate-spin" />
                  Localizando conversa…
                </span>
              ) : contactId &&
                linkedConversation &&
                linkedConversationTargetKey === (deal?.id ?? contactId) ? (
                <TooltipProvider delay={180}>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <Link
                      href={`/inbox?c=${encodeURIComponent(linkedConversation.id)}`}
                      className="bg-primary/10 text-primary hover:bg-primary/20 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors"
                    >
                      <MessageSquare className="h-3 w-3" />
                      Abrir conversa vinculada
                    </Link>

                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Link
                            href={`/inbox?c=${encodeURIComponent(linkedConversation.id)}`}
                            aria-label="Ver as quatro mensagens mais recentes e abrir a conversa vinculada"
                            className="border-border bg-card text-foreground hover:bg-muted inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors"
                          />
                        }
                      >
                        <MessageSquare className="h-3 w-3" />
                        Últimas 4 mensagens
                      </TooltipTrigger>
                      <TooltipContent
                        side="top"
                        align="start"
                        className="bg-popover text-popover-foreground ring-border block w-80 max-w-[min(20rem,calc(100vw-2rem))] p-3 text-left shadow-xl ring-1"
                      >
                        <p className="mb-2 text-xs font-semibold">
                          Prévia da conversa
                        </p>
                        {linkedMessages.length === 0 ? (
                          <p className="text-muted-foreground text-xs">
                            Ainda não há mensagens nesta conversa.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {linkedMessages.map((message) => {
                              const outbound =
                                message.sender_type !== 'customer';
                              return (
                                <div
                                  key={message.id}
                                  className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}
                                >
                                  <div
                                    className={`max-w-[88%] rounded-lg px-2.5 py-1.5 ${
                                      outbound
                                        ? 'bg-primary text-primary-foreground'
                                        : 'bg-muted text-foreground'
                                    }`}
                                  >
                                    <p className="line-clamp-2 text-[11px] leading-relaxed">
                                      {messagePreviewText(message)}
                                    </p>
                                    <p
                                      className={`mt-0.5 text-[9px] ${
                                        outbound
                                          ? 'text-primary-foreground/70'
                                          : 'text-muted-foreground'
                                      }`}
                                    >
                                      {outbound ? 'Equipe' : 'Contato'} ·{' '}
                                      {new Date(
                                        message.created_at
                                      ).toLocaleTimeString('pt-BR', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}
                                    </p>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                        <p className="text-muted-foreground mt-2 text-[10px]">
                          Clique no botão para abrir esta conversa.
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </TooltipProvider>
              ) : null}
            </div>

            <div className="grid grid-cols-[1fr_100px] gap-3">
              <div className="grid gap-2">
                <Label className="text-muted-foreground">Cidade</Label>
                <Input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Aracaju"
                  className="border-border bg-muted text-foreground"
                />
              </div>
              <div className="grid gap-2">
                <Label className="text-muted-foreground">UF</Label>
                <select
                  value={stateCode}
                  onChange={(e) => setStateCode(e.target.value)}
                  className="border-border bg-muted text-foreground focus:border-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none"
                >
                  <option value="">-</option>
                  {BRAZIL_STATES.map((state) => (
                    <option key={state} value={state}>
                      {state}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {canEditSettings && (
              <div className="grid grid-cols-[1fr_110px] gap-3">
                <div className="grid gap-2">
                  <Label className="text-muted-foreground">Valor</Label>
                  <div className="relative">
                    <DollarSign className="text-muted-foreground absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2" />
                    <Input
                      type="number"
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      placeholder="0"
                      className="border-border bg-muted text-foreground pl-7"
                    />
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label className="text-muted-foreground">Moeda</Label>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="border-border bg-muted text-foreground focus:border-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="grid gap-2">
              <Label className="text-muted-foreground">
                Previsão de fechamento
              </Label>
              <Input
                type="date"
                value={expectedCloseDate}
                onChange={(e) => setExpectedCloseDate(e.target.value)}
                className="border-border bg-muted text-foreground"
              />
            </div>

            <div className="grid gap-2">
              <Label className="text-muted-foreground">Etapa</Label>
              <select
                value={stageId}
                onChange={(e) => setStageId(e.target.value)}
                className="border-border bg-muted text-foreground focus:border-primary h-9 w-full rounded-lg border px-2.5 text-sm outline-none"
              >
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-2">
              <Label className="text-muted-foreground">Responsável</Label>
              <div className="flex gap-2">
                <select
                  value={assignedTo}
                  onChange={(e) => setAssignedTo(e.target.value)}
                  className="border-border bg-muted text-foreground focus:border-primary h-9 min-w-0 flex-1 rounded-lg border px-2.5 text-sm outline-none"
                >
                  <option value="">Sem responsável</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name || p.email}
                    </option>
                  ))}
                </select>
                {hasSalesActions && deal?.id ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={distributeRoundRobin}
                    disabled={distributing}
                  >
                    {distributing ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Shuffle className="size-4" />
                    )}
                    Distribuir
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="border-border bg-muted/30 space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-muted-foreground flex items-center gap-1.5">
                  <StickyNote className="size-4" />
                  Adicionar nota
                </Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAppointmentOpen(true)}
                  disabled={!contactId}
                >
                  <CalendarPlus className="size-4" />
                  Novo agendamento
                </Button>
              </div>
              <Textarea
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="Registre o que foi conversado ou o próximo passo..."
                className="border-border bg-muted text-foreground min-h-[80px]"
              />
              {contactId ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleAddNote}
                  disabled={!newNote.trim() || savingNote}
                >
                  {savingNote ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <StickyNote className="size-4" />
                  )}
                  Adicionar nota agora
                </Button>
              ) : (
                <p className="text-muted-foreground text-xs">
                  A nota será adicionada ao histórico quando o negócio e o
                  contato forem criados. Para agendar, salve primeiro.
                </p>
              )}

              {contactNotes.length > 0 && (
                <div className="border-border/60 space-y-2 border-t pt-3">
                  <p className="text-muted-foreground text-[10px] font-medium tracking-wider uppercase">
                    Notas recentes
                  </p>
                  {contactNotes.slice(0, 3).map((note) => (
                    <div
                      key={note.id}
                      className="bg-background/60 rounded-md px-3 py-2"
                    >
                      <p className="text-muted-foreground line-clamp-2 text-xs whitespace-pre-wrap">
                        {note.note_text}
                      </p>
                      <p className="text-muted-foreground/70 mt-1 text-[10px]">
                        {new Date(note.created_at).toLocaleString('pt-BR', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {deal && (
              <div className="border-border bg-muted/50 space-y-2 rounded-lg border p-3">
                <p className="text-muted-foreground text-xs font-medium tracking-wider uppercase">
                  Status
                </p>
                <div className="grid grid-cols-1 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setOutcomeAction('qualification')}
                    disabled={!!statusAction}
                    className="min-h-10 w-full"
                  >
                    <Target className="h-4 w-4" />
                    Qualificar
                  </Button>
                  {isEventDeal ? (
                    deal.stage_id === eventPaymentStageId && canEditSettings ? (
                      <div className="space-y-3 rounded-lg border p-3">
                        <Button
                          type="button"
                          className="w-full"
                          onClick={() =>
                            setShowPaymentConfirmation((value) => !value)
                          }
                        >
                          <Check className="h-4 w-4" /> Confirmar pagamento
                        </Button>
                        {showPaymentConfirmation && (
                          <div className="space-y-3">
                            <p className="text-muted-foreground text-xs">
                              Confira a transação no PagBank. Um comprovante
                              enviado no WhatsApp não confirma o recebimento.
                            </p>
                            <div className="grid gap-1.5">
                              <Label htmlFor="event-payment-reference">
                                Referência da transação
                              </Label>
                              <Input
                                id="event-payment-reference"
                                value={paymentReference}
                                onChange={(event) =>
                                  setPaymentReference(event.target.value)
                                }
                              />
                            </div>
                            <div className="grid gap-1.5">
                              <Label htmlFor="event-payment-method">
                                Forma de pagamento
                              </Label>
                              <select
                                id="event-payment-method"
                                value={paymentMethod}
                                onChange={(event) =>
                                  setPaymentMethod(
                                    event.target.value as
                                      'pix' | 'card' | 'other'
                                  )
                                }
                                className="border-input bg-background min-h-10 rounded-md border px-3"
                              >
                                <option value="pix">Pix</option>
                                <option value="card">Cartão</option>
                                <option value="other">Outra</option>
                              </select>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div className="grid gap-1.5">
                                <Label htmlFor="event-payment-amount">
                                  Valor recebido (R$)
                                </Label>
                                <Input
                                  id="event-payment-amount"
                                  inputMode="decimal"
                                  value={paymentAmount}
                                  onChange={(event) =>
                                    setPaymentAmount(event.target.value)
                                  }
                                />
                              </div>
                              <div className="grid gap-1.5">
                                <Label htmlFor="event-ticket-quantity">
                                  Ingressos
                                </Label>
                                <Input
                                  id="event-ticket-quantity"
                                  type="number"
                                  min="1"
                                  max="100"
                                  value={ticketQuantity}
                                  onChange={(event) =>
                                    setTicketQuantity(event.target.value)
                                  }
                                />
                              </div>
                            </div>
                            <Button
                              type="button"
                              className="w-full"
                              disabled={confirmingPayment}
                              onClick={confirmEventPayment}
                            >
                              {confirmingPayment ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : null}
                              Validar no CRM após conferir no PagBank
                            </Button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-muted-foreground text-xs">
                        Nesta operação, a compra só pode ser confirmada por um
                        administrador após verificar o pagamento.
                      </p>
                    )
                  ) : (
                    <Button
                      type="button"
                      onClick={() => handleStatusChange('won')}
                      disabled={!!statusAction || deal.status === 'won'}
                      className="bg-primary text-primary-foreground hover:bg-primary/90 min-h-10 w-full gap-1.5 px-2 text-sm whitespace-nowrap disabled:opacity-50"
                    >
                      {statusAction === 'won' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <>
                          <Check className="h-4 w-4 shrink-0" />
                          Marcar como ganho
                        </>
                      )}
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={() => setOutcomeAction('disqualification')}
                    disabled={!!statusAction || deal.status === 'lost'}
                    variant="destructive"
                    className="min-h-10 w-full gap-1.5 px-2 text-sm whitespace-nowrap disabled:opacity-50"
                  >
                    <X className="h-4 w-4 shrink-0" />
                    Marcar como perdido
                  </Button>
                </div>
                {deal.status && deal.status !== 'open' && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleStatusChange('open')}
                    disabled={!!statusAction}
                    className="text-muted-foreground hover:text-foreground w-full"
                  >
                    {statusAction === 'open' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RotateCcw className="h-4 w-4" />
                    )}
                    Reabrir negócio
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="border-border/50 bg-popover/80 border-t p-4">
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="border-border text-muted-foreground hover:bg-muted flex-1 bg-transparent"
              >
                Cancelar
              </Button>
              <Button
                onClick={handleSave}
                disabled={
                  saving ||
                  !title.trim() ||
                  !stageId ||
                  (!contactId && !newContactPhone.trim())
                }
                className="bg-primary text-primary-foreground hover:bg-primary/90 flex-1"
              >
                {saving
                  ? 'Salvando...'
                  : deal
                    ? 'Salvar alterações'
                    : 'Criar negócio'}
              </Button>
            </div>

            {deal &&
              (confirmDelete ? (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs">
                  <span className="text-red-300">Excluir este negócio?</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={deleting}
                      className="text-muted-foreground hover:bg-muted rounded px-2 py-1"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {deleting ? 'Excluindo...' : 'Confirmar'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="mt-3 flex w-full items-center justify-center gap-1 text-xs text-red-400 hover:text-red-300"
                >
                  <Trash2 className="h-3 w-3" />
                  Excluir negócio
                </button>
              ))}
          </div>
        </div>

        {deal && outcomeAction && (
          <DealOutcomeDialog
            open
            onOpenChange={(nextOpen) => {
              if (!nextOpen) setOutcomeAction(null);
            }}
            deal={deal}
            outcomeType={outcomeAction}
            onSaved={() => {
              setOutcomeAction(null);
              onOpenChange(false);
              onSaved();
            }}
          />
        )}

        {contactId && (
          <AppointmentDialog
            open={appointmentOpen}
            onOpenChange={setAppointmentOpen}
            contactId={contactId}
            contactLabel={selectedContact?.name || selectedContact?.phone}
            dealId={deal?.id}
            onCreated={async () => {
              await refreshNotes(contactId);
              onSaved();
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
