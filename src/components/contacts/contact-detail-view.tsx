'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { formatCurrency } from '@/lib/currency';
import { toast } from 'sonner';
import type { Contact, Tag, ContactNote, CustomField, Deal, PipelineStage, MessageTemplate } from '@/types';
import {
  TemplatePicker,
  type TemplateSendValues,
} from '@/components/inbox/template-picker';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import Link from 'next/link';
import { DealForm } from '@/components/pipelines/deal-form';
import { LaunchContactDeal } from '@/components/inbox/contact-sidebar';
import { AiConversationInsight } from '@/components/inbox/ai-conversation-insight';
import { LeadOverview, chatStatus, dealStatus, leadDate, type LeadThread } from './lead-overview';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  Phone,
  Mail,
  Building2,
  Copy,
  Check,
  Loader2,
  Plus,
  Trash2,
  Save,
  ArrowUpRight,
  Layers3,
  DollarSign,
  CalendarPlus,
  LayoutTemplate,
  MapPin,
  Cake,
} from 'lucide-react';
import { BRAZIL_STATES, normalizeCity, normalizeStateCode } from '@/lib/contacts/location';
import { AppointmentDialog } from '@/components/contacts/appointment-dialog';
import { extractDealFinancial } from '@/lib/deals/financials';
import { formatBirthday, parseBirthdayInput } from '@/lib/contacts/birthday';

interface Lead360Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contactId: string | null;
  onUpdated: () => void;
  initialDeal?: Deal;
  initialStages?: PipelineStage[];
  conversationId?: string;
  disableSend?: boolean;
}

export function Lead360Dialog(props: Lead360Props) {
  const { accountId } = useAuth();
  return props.open ? <Lead360Body key={`${accountId}:${props.contactId}:${props.initialDeal?.id ?? ''}:${props.conversationId ?? ''}`} {...props}/> : null;
}

function Lead360Body({
  open,
  onOpenChange,
  contactId,
  onUpdated,
  initialDeal, initialStages, conversationId, disableSend = false,
}: Lead360Props) {
  const supabase = createClient();
  const { accountId, defaultCurrency, canEditSettings, canSendMessages } = useAuth();

  const [contact, setContact] = useState<Contact | null>(null);
  const [loading, setLoading] = useState(Boolean(contactId));
  const [tab, setTab] = useState('overview');
  const [threads, setThreads] = useState<LeadThread[]>([]);
  const [threadsFailed, setThreadsFailed] = useState(false);
  const [dealsFailed, setDealsFailed] = useState(false);
  const [editor, setEditor] = useState<{deal: Deal; stages: PipelineStage[]} | null>(null);
  const [copiedPhone, setCopiedPhone] = useState(false);

  // Send template — lets the business initiate (or re-open) a conversation
  // with this contact by sending an approved template. The send route
  // find-or-creates the conversation, so no inbound message is required.
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [sendingTemplate, setSendingTemplate] = useState(false);

  // Details tab
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editStateCode, setEditStateCode] = useState('');
  const [editBirthday, setEditBirthday] = useState('');
  const [savingDetails, setSavingDetails] = useState(false);

  // Tags tab
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [contactTagIds, setContactTagIds] = useState<string[]>([]);
  const [savingTags, setSavingTags] = useState(false);

  // Notes tab
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [newNote, setNewNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [appointmentOpen, setAppointmentOpen] = useState(false);

  // Custom fields tab
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [savingCustom, setSavingCustom] = useState(false);
  const [loadingCustom, setLoadingCustom] = useState(false);

  // Deals tab
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loadingDeals, setLoadingDeals] = useState(false);

  const fetchContact = useCallback(async () => {
    if (!contactId) return;
    setLoading(true);

    const { data } = await supabase
      .from('contacts')
      .select('*')
      .eq('id', contactId)
      .single();

    if (data) {
      setContact(data);
      setEditName(data.name ?? '');
      setEditPhone(data.phone ?? '');
      setEditEmail(data.email ?? '');
      setEditCompany(data.company ?? '');
      setEditCity(data.city ?? '');
      setEditStateCode(data.state_code ?? '');
      setEditBirthday(formatBirthday(data));
    }
    setLoading(false);
  }, [contactId, supabase]);

  const fetchTags = useCallback(async () => {
    if (!contactId) return;

    const [tagsRes, contactTagsRes] = await Promise.all([
      supabase.from('tags').select('*').order('name'),
      supabase.from('contact_tags').select('tag_id').eq('contact_id', contactId),
    ]);

    if (tagsRes.data) setAllTags(tagsRes.data);
    if (contactTagsRes.data) {
      setContactTagIds(contactTagsRes.data.map((ct) => ct.tag_id));
    }
  }, [contactId, supabase]);

  const fetchNotes = useCallback(async () => {
    if (!contactId) return;
    setLoadingNotes(true);

    const { data } = await supabase
      .from('contact_notes')
      .select('*')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });

    if (data) setNotes(data);
    setLoadingNotes(false);
  }, [contactId, supabase]);

  const fetchCustomFields = useCallback(async () => {
    if (!contactId) return;
    setLoadingCustom(true);

    const [fieldsRes, valuesRes] = await Promise.all([
      supabase.from('custom_fields').select('*').order('field_name'),
      supabase
        .from('contact_custom_values')
        .select('*')
        .eq('contact_id', contactId),
    ]);

    if (fieldsRes.data) setCustomFields(fieldsRes.data);
    if (valuesRes.data) {
      const map: Record<string, string> = {};
      valuesRes.data.forEach((v) => {
        map[v.custom_field_id] = v.value ?? '';
      });
      setCustomValues(map);
    }
    setLoadingCustom(false);
  }, [contactId, supabase]);

  const fetchDeals = useCallback(async () => {
    if (!contactId) return;
    setLoadingDeals(true);
    const { data, error } = await supabase
      .from('deals')
      .select('*, financial:deal_financials(value, currency), stage:pipeline_stages(*), assignee:profiles!deals_assigned_to_fkey(id,full_name)')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });
    setDealsFailed(Boolean(error));
    setDeals(
      ((data ?? []) as unknown as Deal[]).map((deal) => {
        const financial = extractDealFinancial(deal.financial);
        return {
          ...deal,
          value: canEditSettings ? Number(financial?.value ?? 0) : 0,
          currency: financial?.currency ?? deal.currency,
        };
      }),
    );
    setLoadingDeals(false);
  }, [contactId, supabase, canEditSettings]);

  const fetchThreads = useCallback(async () => {
    if (!contactId || !accountId) return;
    const {data, error} = await supabase.from('conversations')
      .select('id, status, last_message_text, last_message_at, created_at')
      .eq('account_id', accountId).eq('contact_id', contactId)
      .order('last_message_at', {ascending:false, nullsFirst:false}).order('created_at', {ascending:false});
    setThreadsFailed(Boolean(error));
    setThreads(data ?? []);
  }, [supabase, contactId, accountId]);

  async function editDeal(deal: Deal) {
    if (!canSendMessages) return;
    let options = initialStages?.filter(s => s.pipeline_id === deal.pipeline_id);
    if (!options?.length) {
      const {data, error} = await supabase.from('pipeline_stages').select('*')
        .eq('pipeline_id', deal.pipeline_id).order('position');
      if (error || !data?.length) { toast.error('Não foi possível carregar as etapas deste negócio.'); return; }
      options = data as PipelineStage[];
    }
    setEditor({deal: {...deal, contact: contact ?? deal.contact}, stages: options});
  }

  useEffect(() => {
    if (open && contactId) {
      fetchContact();
      fetchTags();
      fetchNotes();
      fetchCustomFields();
      fetchDeals();
      fetchThreads();
    }
  }, [open, contactId, fetchContact, fetchTags, fetchNotes, fetchCustomFields, fetchDeals, fetchThreads]);

  async function copyPhone() {
    if (!contact?.phone) return;
    await navigator.clipboard.writeText(contact.phone);
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  }

  async function saveDetails() {
    if (!contactId) return;
    if (!editName.trim() && !editPhone.trim()) {
      toast.error('Informe pelo menos o nome ou o telefone');
      return;
    }
    const parsedBirthday = parseBirthdayInput(editBirthday);
    if (!parsedBirthday.ok) {
      toast.error(parsedBirthday.message);
      return;
    }
    const birthdayValue = parsedBirthday.value;

    setSavingDetails(true);
    const { error } = await supabase
      .from('contacts')
      .update({
        name: editName.trim() || null,
        phone: editPhone.trim(),
        email: editEmail.trim() || null,
        company: editCompany.trim() || null,
        city: normalizeCity(editCity),
        state_code: normalizeStateCode(editStateCode),
        birthday_day: birthdayValue?.day ?? null,
        birthday_month: birthdayValue?.month ?? null,
        birthday_year: birthdayValue?.year ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', contactId);

    if (error) {
      toast.error('Não foi possível atualizar o contato');
    } else {
      toast.success('Contato atualizado');
      fetchContact();
      onUpdated();
    }
    setSavingDetails(false);
  }

  async function toggleTag(tagId: string) {
    if (!contactId) return;
    setSavingTags(true);

    const isSelected = contactTagIds.includes(tagId);

    if (isSelected) {
      const { error } = await supabase
        .from('contact_tags')
        .delete()
        .eq('contact_id', contactId)
        .eq('tag_id', tagId);
      if (!error) {
        setContactTagIds((prev) => prev.filter((id) => id !== tagId));
        onUpdated();
      }
    } else {
      const { error } = await supabase
        .from('contact_tags')
        .insert({ contact_id: contactId, tag_id: tagId });
      if (!error) {
        setContactTagIds((prev) => [...prev, tagId]);
        onUpdated();
      }
    }
    setSavingTags(false);
  }

  async function addNote() {
    if (!contactId || !newNote.trim()) return;
    setSavingNote(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user || !accountId) {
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

    if (error) {
      toast.error('Não foi possível adicionar a nota');
    } else {
      setNewNote('');
      fetchNotes();
      toast.success('Nota adicionada');
    }
    setSavingNote(false);
  }

  async function deleteNote(noteId: string) {
    const { error } = await supabase
      .from('contact_notes')
      .delete()
      .eq('id', noteId);

    if (error) {
      toast.error('Não foi possível excluir a nota');
    } else {
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      toast.success('Nota excluída');
    }
  }

  async function saveCustomFields() {
    if (!contactId) return;
    setSavingCustom(true);

    try {
      // Delete existing values and re-insert
      await supabase
        .from('contact_custom_values')
        .delete()
        .eq('contact_id', contactId);

      const rows = Object.entries(customValues)
        .filter(([, val]) => val.trim())
        .map(([fieldId, val]) => ({
          contact_id: contactId,
          custom_field_id: fieldId,
          value: val.trim(),
        }));

      if (rows.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .insert(rows);
        if (error) throw error;
      }

      toast.success('Campos personalizados salvos');
    } catch {
      toast.error('Não foi possível salvar os campos personalizados');
    }
    setSavingCustom(false);
  }

  async function handleSendTemplate(
    template: MessageTemplate,
    values: TemplateSendValues,
  ) {
    if (!contactId || !canSendMessages || disableSend) return;
    setSendingTemplate(true);
    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // No conversation_id — the route find-or-creates one for this
          // contact, mirroring the inbox template-send payload otherwise.
          contact_id: contactId,
          message_type: 'template',
          template_name: template.name,
          template_language: template.language,
          template_message_params: {
            body: values.body,
            headerText: values.headerText,
            buttonParams: values.buttonParams,
          },
          template_params: values.body,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason = payload?.error || `HTTP ${res.status}`;
        toast.error(`Não foi possível enviar o modelo: ${reason}`);
        return;
      }

      toast.success(`Modelo "${template.name}" enviado`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'erro de conexão';
      toast.error(`Não foi possível enviar o modelo: ${reason}`);
    } finally {
      setSendingTemplate(false);
    }
  }

  function getInitials(name?: string | null) {
    if (!name) return '?';
    return name
      .split(' ')
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  }

  const focusDeal = initialDeal
    ? deals.find(d => d.id === initialDeal.id) ?? initialDeal
    : deals.find(d => !d.status || d.status === 'open') ?? deals[0];
  const focusThread = threads.find(t => t.id === conversationId) ?? threads[0];
  const tabs = [['overview','Visão geral'], ['deals','Negócios'], ['threads','Conversas'], ['notes','Notas'],
    ['details','Cadastro'], ['tags','Etiquetas'], ['custom','Campos personalizados']] as const;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="lead360-dialog flex min-h-0 flex-col overflow-hidden p-0">
        {loading || !contact ? (
          <div className="m-auto max-w-md space-y-4 p-6 text-center">
            <p className="lead-eyebrow">Funil 360</p>
            <DialogTitle>{loading ? 'Carregando lead…' : initialDeal?.title || 'Contato indisponível'}</DialogTitle>
            <DialogDescription>{loading ? 'Consultando o cadastro.' : !contactId && initialDeal ? 'Este negócio ainda não tem contato vinculado.' : 'Não foi possível carregar este contato.'}</DialogDescription>
            {loading ? <Loader2 className="mx-auto size-5 animate-spin"/> : <>
              {contactId && <Button variant="outline" onClick={fetchContact}>Tentar novamente</Button>}
              {initialDeal && canSendMessages && <Button onClick={() => editDeal(initialDeal)}>Editar negócio</Button>}
            </>}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <DialogHeader className="lead-identity">
              <p className="lead-eyebrow flex items-center gap-2"><Layers3 size={15}/> Funil 360</p>
              <div className="flex items-center gap-3">
                <Avatar className="size-12 bg-muted border border-border">
                  <AvatarFallback className="bg-primary/10 text-primary text-sm font-medium">
                    {getInitials(contact.name)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <DialogTitle className="truncate text-xl font-semibold tracking-tight sm:text-2xl">
                    {contact.name || 'Sem nome'}
                  </DialogTitle>
                  <DialogDescription className="sr-only">Cadastro, oportunidades e histórico do lead.</DialogDescription>
                  <div className="flex flex-wrap items-center gap-3 mt-1.5 text-xs text-muted-foreground">
                    {contact.phone ? (
                      <button
                        onClick={copyPhone}
                        className="flex items-center gap-1 hover:text-primary transition-colors cursor-pointer"
                      >
                        <Phone className="size-3" />
                        {contact.phone}
                        {copiedPhone ? (
                          <Check className="size-3 text-primary" />
                        ) : (
                          <Copy className="size-3" />
                        )}
                      </button>
                    ) : (
                      <span className="flex items-center gap-1">
                        <Phone className="size-3" />
                        Telefone não informado
                      </span>
                    )}
                    {contact.birthday_day && contact.birthday_month ? (
                      <span className="flex items-center gap-1">
                        <Cake className="size-3" />
                        {formatBirthday(contact)}
                      </span>
                    ) : null}
                    {contact.email && (
                      <span className="flex items-center gap-1">
                        <Mail className="size-3" />
                        {contact.email}
                      </span>
                    )}
                    {contact.company && (
                      <span className="flex items-center gap-1">
                        <Building2 className="size-3" />
                        {contact.company}
                      </span>
                    )}
                    {(contact.city || contact.state_code) && (
                      <span className="flex items-center gap-1">
                        <MapPin className="size-3" />
                        {[contact.city, contact.state_code].filter(Boolean).join(' - ')}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              {canSendMessages && <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setAppointmentOpen(true)}><CalendarPlus/> Agendar</Button>
                <Button
                  size="sm"
                  onClick={() => setTemplatePickerOpen(true)}
                  disabled={disableSend || sendingTemplate || !contact.phone}
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  {sendingTemplate ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <LayoutTemplate className="size-4" />
                  )}
                  Enviar modelo
                </Button>
              </div>}
            </DialogHeader>

            {/* Tabs */}
            <Tabs value={tab} onValueChange={v => setTab(String(v))} className="flex min-h-0 flex-1 flex-col gap-0">
              <div className="lead-tab-rail"><TabsList aria-label="Seções do Funil 360" className="lead-tabs">
                {tabs.map(([value,label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
              </TabsList></div>
              <TabsContent value="overview" className="lead-panel overflow-y-auto">
                <LeadOverview contact={contact} deal={focusDeal} note={notes[0]} thread={threads[0]}
                  tags={allTags.filter(t => contactTagIds.includes(t.id))} onTab={setTab} onEdit={editDeal}
                  canEdit={canSendMessages} showValue={canEditSettings} currency={defaultCurrency}
                  dealsFailed={dealsFailed} threadsFailed={threadsFailed}/>
              </TabsContent>
              <TabsContent value="threads" className="lead-panel space-y-3 overflow-y-auto">
                <h3 className="text-base font-semibold">Histórico de conversas</h3>
                {threadsFailed ? <Button variant="outline" onClick={fetchThreads}>Tentar carregar conversas</Button> :
                 !threads.length ? <p className="text-muted-foreground">Nenhuma conversa vinculada a este lead.</p> :
                 threads.map(t => <Link key={t.id} href={`/inbox?c=${encodeURIComponent(t.id)}`} onClick={() => onOpenChange(false)} className="lead-tile flex items-center justify-between gap-3">
                   <span className="min-w-0"><strong>{chatStatus[t.status]}</strong> · {leadDate(t.last_message_at || t.created_at)}
                   <span className="mt-1 block truncate text-muted-foreground">{t.last_message_text || 'Sem prévia de mensagem'}</span></span>
                   <span className="lead-link">Abrir <ArrowUpRight size={14}/></span></Link>)}
                {focusThread && <AiConversationInsight conversationId={focusThread.id}/>}
              </TabsContent>

              {/* Details Tab */}
              <TabsContent value="details" className="lead-panel flex-1 overflow-y-auto">
                <div className="grid items-start gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">Nome</Label>
                    <Input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">
                      Telefone
                    </Label>
                    <Input
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                    <p className="text-muted-foreground text-[11px]">
                      Opcional. Pode ser adicionado depois.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">
                      Aniversário
                    </Label>
                    <Input
                      value={editBirthday}
                      onChange={(e) => setEditBirthday(e.target.value)}
                      placeholder="DD/MM ou DD/MM/AAAA"
                      inputMode="numeric"
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                    <p className="text-muted-foreground text-[11px]">
                      O ano é opcional.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">Email</Label>
                    <Input
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">Empresa</Label>
                    <Input
                      value={editCompany}
                      onChange={(e) => setEditCompany(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-[1fr_90px] gap-3">
                    <div className="space-y-1.5">
                      <Label className="text-muted-foreground text-xs">Cidade</Label>
                      <Input
                        value={editCity}
                        onChange={(e) => setEditCity(e.target.value)}
                        className="bg-muted border-border text-foreground h-8 text-sm"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-muted-foreground text-xs">UF</Label>
                      <select
                        value={editStateCode}
                        onChange={(e) => setEditStateCode(e.target.value)}
                        className="h-8 w-full rounded-lg border border-border bg-muted px-2 text-sm text-foreground outline-none focus:border-primary"
                      >
                        <option value="">-</option>
                        {BRAZIL_STATES.map((state) => (
                          <option key={state} value={state}>{state}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <Button
                    onClick={saveDetails}
                    disabled={!canSendMessages || savingDetails}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground w-full"
                    size="sm"
                  >
                    {savingDetails ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    Salvar alterações
                  </Button>
                </div>
              </TabsContent>

              {/* Tags Tab */}
              <TabsContent value="tags" className="lead-panel flex-1 overflow-y-auto">
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    Clique em uma etiqueta para adicionar ou remover deste contato.
                  </p>
                  {allTags.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Nenhuma etiqueta disponível. Crie etiquetas em Configurações.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {allTags.map((tag) => {
                        const selected = contactTagIds.includes(tag.id);
                        return (
                          <button
                            key={tag.id}
                            onClick={() => toggleTag(tag.id)}
                            disabled={!canSendMessages || savingTags}
                            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium transition-all cursor-pointer ${
                              selected
                                ? 'ring-2 ring-primary ring-offset-1 ring-offset-border'
                                : 'opacity-50 hover:opacity-80'
                            }`}
                            style={{
                              backgroundColor: tag.color + '20',
                              color: tag.color,
                            }}
                          >
                            {selected && <Check className="size-3 mr-1" />}
                            {tag.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </TabsContent>

              {/* Notes Tab */}
              <TabsContent value="notes" className="lead-panel flex-1 flex flex-col min-h-0 overflow-y-auto">
                <div className="space-y-2 mb-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      Histórico compartilhado deste contato
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!canSendMessages} onClick={() => setAppointmentOpen(true)}
                    >
                      <CalendarPlus className="size-3.5" />
                      Novo agendamento
                    </Button>
                  </div>
                  <Textarea
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder="Escreva uma nota..."
                    className="bg-muted border-border text-foreground placeholder:text-muted-foreground min-h-[60px] text-sm resize-none"
                  />
                  <Button
                    onClick={addNote}
                    disabled={!canSendMessages || !newNote.trim() || savingNote}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground"
                    size="sm"
                  >
                    {savingNote ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Plus className="size-3.5" />
                    )}
                    Adicionar nota
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-2">
                  {loadingNotes ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="size-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : notes.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-8">
                      Nenhuma nota ainda.
                    </p>
                  ) : (
                    notes.map((note) => (
                      <div
                        key={note.id}
                        className="rounded-lg bg-muted/50 border border-border/50 p-3 group"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm text-muted-foreground whitespace-pre-wrap flex-1">
                            {note.note_text}
                          </p>
                          <button
                            disabled={!canSendMessages} aria-label="Excluir nota"
                            onClick={() => deleteNote(note.id)}
                            className="sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-red-400 transition-all cursor-pointer shrink-0"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1.5">
                          {new Date(note.created_at).toLocaleDateString('pt-BR', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </TabsContent>

              {/* Custom Fields Tab */}
              <TabsContent value="custom" className="lead-panel flex-1 overflow-y-auto">
                {loadingCustom ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                  </div>
                ) : customFields.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">
                    Nenhum campo personalizado definido. Crie campos em Configurações.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {customFields.map((field) => (
                      <div key={field.id} className="space-y-1.5">
                        <Label className="text-muted-foreground text-xs capitalize">
                          {field.field_name}
                        </Label>
                        <Input
                          value={customValues[field.id] ?? ''}
                          onChange={(e) =>
                            setCustomValues((prev) => ({
                              ...prev,
                              [field.id]: e.target.value,
                            }))
                          }
                          placeholder={`Informe ${field.field_name}...`}
                          className="bg-muted border-border text-foreground h-8 text-sm placeholder:text-muted-foreground"
                        />
                      </div>
                    ))}
                    <Button
                      onClick={saveCustomFields}
                      disabled={!canSendMessages || savingCustom}
                      className="bg-primary hover:bg-primary/90 text-primary-foreground w-full"
                      size="sm"
                    >
                      {savingCustom ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Save className="size-3.5" />
                      )}
                      Salvar campos
                    </Button>
                  </div>
                )}
              </TabsContent>

              {/* Deals Tab */}
              <TabsContent value="deals" className="lead-panel flex-1 overflow-y-auto">
                <div className="mb-4 flex items-center justify-between gap-2"><h3 className="text-base font-semibold">Negócios do lead</h3>
                  {canSendMessages && <LaunchContactDeal contact={contact} onCreated={() => { void fetchDeals(); onUpdated(); }}/>}</div>
                {dealsFailed ? <Button variant="outline" onClick={fetchDeals}>Tentar carregar negócios</Button> : loadingDeals ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="size-5 animate-spin text-primary" />
                  </div>
                ) : deals.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Nenhum negócio ainda</p>
                ) : (
                  <div className="space-y-2">
                    {deals.map((deal) => (
                      <div
                        key={deal.id}
                        className="rounded-lg border border-border bg-muted/50 p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-medium text-foreground">
                            {deal.title}
                          </p>
                          {deal.stage && (
                            <span
                              className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: `${deal.stage.color}20`,
                                color: deal.stage.color,
                              }}
                            >
                              {deal.stage.name}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-xs text-muted-foreground">
                          {canEditSettings ? (
                            <span className="flex items-center gap-1">
                              <DollarSign className="size-3" />
                              {formatCurrency(
                                deal.value ?? 0,
                                deal.currency || defaultCurrency,
                              )}
                            </span>
                          ) : (
                            <span>—</span>
                          )}
                          {deal.status && deal.status !== 'open' && (
                            <span
                              className={
                                deal.status === 'won'
                                  ? 'text-primary'
                                  : 'text-red-400'
                              }
                            >
                              {dealStatus[deal.status]}
                            </span>
                          )}
                        </div>
                        {canSendMessages && <button type="button" className="lead-link mt-3" onClick={() => editDeal(deal)}>Editar negócio <ArrowUpRight size={14}/></button>}
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </div>
        )}
      </DialogContent>
    {editor && <DealForm open deal={editor.deal} pipelineId={editor.deal.pipeline_id} stages={editor.stages}
      onOpenChange={v => {if (!v) setEditor(null);}} onSaved={() => { void fetchDeals(); void fetchNotes(); onUpdated(); }}/>}
    <TemplatePicker
      open={templatePickerOpen}
      onOpenChange={setTemplatePickerOpen}
      onSelect={handleSendTemplate}
    />
    {contactId && (
      <AppointmentDialog
        open={appointmentOpen}
        onOpenChange={setAppointmentOpen}
        contactId={contactId}
        contactLabel={contact?.name || contact?.phone || 'Contato'}
        onCreated={fetchNotes}
      />
    )}
    </Dialog>
  );
}
