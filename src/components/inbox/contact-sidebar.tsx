'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import type {
  Contact,
  Deal,
  ContactNote,
  Pipeline,
  PipelineStage,
  Tag,
} from '@/types';
import {
  Phone,
  Mail,
  Copy,
  Check,
  Tag as TagIcon,
  DollarSign,
  StickyNote,
  Plus,
  Briefcase,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { toast } from 'sonner';
import {
  extractDealFinancial,
  upsertDealFinancial,
} from '@/lib/deals/financials';
import { AiConversationInsight } from './ai-conversation-insight';

interface ContactSidebarProps {
  contact: Contact | null;
  conversationId?: string | null;
}

const LEGACY_STAGE_NAMES_PT: Record<string, string> = {
  'New Lead': 'Novo lead',
  Qualified: 'Qualificado',
  'Proposal Sent': 'Proposta enviada',
  Negotiation: 'Negociação',
  Won: 'Ganho',
  Lost: 'Perdido',
};

export function ContactSidebar({
  contact,
  conversationId = null,
}: ContactSidebarProps) {
  const { accountId, account, defaultCurrency, canEditSettings } = useAuth();
  const [copied, setCopied] = useState(false);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [tags, setTags] = useState<(Tag & { contact_tag_id: string })[]>([]);
  const [newNote, setNewNote] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [dealDialogOpen, setDealDialogOpen] = useState(false);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [dealPipelineId, setDealPipelineId] = useState('');
  const [dealStageId, setDealStageId] = useState('');
  const [dealTitle, setDealTitle] = useState('');
  const [dealValue, setDealValue] = useState('');
  const [creatingDeal, setCreatingDeal] = useState(false);

  const selectedStages = stages.filter(
    (stage) => stage.pipeline_id === dealPipelineId
  );

  const fetchContactData = useCallback(async () => {
    if (!contact) return;

    const supabase = createClient();

    // Fetch deals, notes, and tags in parallel
    const [dealsRes, notesRes, tagsRes] = await Promise.all([
      supabase
        .from('deals')
        .select(
          '*, financial:deal_financials(value, currency), stage:pipeline_stages(*)'
        )
        .eq('contact_id', contact.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('contact_notes')
        .select('*')
        .eq('contact_id', contact.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('contact_tags')
        .select('id, tag_id, tags(*)')
        .eq('contact_id', contact.id),
    ]);

    if (dealsRes.data) {
      setDeals(
        (dealsRes.data as unknown as Deal[]).map((deal) => {
          const financial = extractDealFinancial(deal.financial);
          return {
            ...deal,
            value: canEditSettings ? Number(financial?.value ?? 0) : 0,
            currency: financial?.currency ?? deal.currency,
          };
        })
      );
    }
    if (notesRes.data) setNotes(notesRes.data);
    if (tagsRes.data) {
      const mapped = tagsRes.data
        .filter((ct: Record<string, unknown>) => ct.tags)
        .map((ct: Record<string, unknown>) => ({
          ...(ct.tags as Tag),
          contact_tag_id: ct.id as string,
        }));
      setTags(mapped);
    }
  }, [contact, canEditSettings]);

  const fetchPipelineOptions = useCallback(async () => {
    const supabase = createClient();
    const [pipelinesRes, stagesRes] = await Promise.all([
      supabase.from('pipelines').select('*').order('created_at'),
      supabase.from('pipeline_stages').select('*').order('position'),
    ]);

    const pipelineRows = (pipelinesRes.data ?? []).map((pipeline) => ({
      ...pipeline,
      name:
        pipeline.name === 'Sales Pipeline' ? 'Funil de vendas' : pipeline.name,
    })) as Pipeline[];
    const stageRows = (stagesRes.data ?? []).map((stage) => ({
      ...stage,
      name: LEGACY_STAGE_NAMES_PT[stage.name] ?? stage.name,
    })) as PipelineStage[];

    setPipelines(pipelineRows);
    setStages(stageRows);

    const firstPipeline = pipelineRows[0];
    const firstStage = firstPipeline
      ? stageRows.find((stage) => stage.pipeline_id === firstPipeline.id)
      : null;
    setDealPipelineId(firstPipeline?.id ?? '');
    setDealStageId(firstStage?.id ?? '');
  }, []);

  // Load on contact change. setContactData/setTags run inside async
  // Supabase callbacks, not synchronously in the effect body.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchContactData();
  }, [fetchContactData]);

  const handleOpenDealDialog = useCallback(() => {
    if (!contact) return;
    setDealTitle(`Oportunidade - ${contact.name || contact.phone}`);
    setDealValue('');
    setDealDialogOpen(true);
    void fetchPipelineOptions();
  }, [contact, fetchPipelineOptions]);

  const handleCopyPhone = useCallback(async () => {
    if (!contact?.phone) return;
    await navigator.clipboard.writeText(contact.phone);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    // Dep is the whole `contact` object (not `contact?.phone`) so the
    // React Compiler's inference agrees with the manual dep list —
    // fixes the `preserve-manual-memoization` lint error.
  }, [contact]);

  const handleAddNote = useCallback(async () => {
    if (!contact || !newNote.trim()) return;
    if (!accountId) return;
    setAddingNote(true);

    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;

    const { data, error } = await supabase
      .from('contact_notes')
      .insert({
        contact_id: contact.id,
        account_id: accountId,
        user_id: user?.id,
        note_text: newNote.trim(),
      })
      .select()
      .single();

    if (!error && data) {
      setNotes((prev) => [data, ...prev]);
      setNewNote('');
    }
    setAddingNote(false);
  }, [contact, newNote, accountId]);

  const handleCreateDeal = useCallback(async () => {
    if (!contact || !accountId || !dealPipelineId || !dealStageId) return;
    const title = dealTitle.trim();
    if (!title) {
      toast.error('Informe um nome para o negócio');
      return;
    }

    setCreatingDeal(true);
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      toast.error('Você precisa estar autenticado');
      setCreatingDeal(false);
      return;
    }

    const { data: latestConversation } = await supabase
      .from('conversations')
      .select('assigned_agent_id')
      .eq('contact_id', contact.id)
      .order('last_message_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    let assignedTo: string | null = null;
    if (latestConversation?.assigned_agent_id) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('id')
        .eq('user_id', latestConversation.assigned_agent_id)
        .eq('account_id', accountId)
        .maybeSingle();
      assignedTo = profile?.id ?? null;
    }

    const { data: createdDeal, error } = await supabase
      .from('deals')
      .insert({
        account_id: accountId,
        user_id: user.id,
        contact_id: contact.id,
        pipeline_id: dealPipelineId,
        stage_id: dealStageId,
        assigned_to: assignedTo,
        title,
        value: 0,
        currency: defaultCurrency,
        status: 'open',
      })
      .select('id')
      .single();

    if (error) {
      toast.error('Não foi possível criar o negócio');
      setCreatingDeal(false);
      return;
    }

    if (canEditSettings) {
      try {
        await upsertDealFinancial(supabase, {
          dealId: createdDeal.id,
          accountId,
          value: Number.parseFloat(dealValue) || 0,
          currency: defaultCurrency,
        });
      } catch {
        toast.warning('Negócio criado, mas não foi possível salvar o valor');
      }
    }

    toast.success('Contato lançado no funil');
    setDealDialogOpen(false);
    await fetchContactData();
    setCreatingDeal(false);
  }, [
    accountId,
    contact,
    dealPipelineId,
    dealStageId,
    dealTitle,
    dealValue,
    defaultCurrency,
    canEditSettings,
    fetchContactData,
  ]);

  const handlePipelineChange = useCallback(
    (pipelineId: string) => {
      setDealPipelineId(pipelineId);
      const firstStage = stages.find(
        (stage) => stage.pipeline_id === pipelineId
      );
      setDealStageId(firstStage?.id ?? '');
    },
    [stages]
  );

  if (!contact) {
    return (
      <div className="border-border bg-card nova:border-border/60 nova:bg-card/72 nova:backdrop-blur-xl flex h-full w-70 items-center justify-center border-l">
        <p className="text-muted-foreground text-sm">Selecione uma conversa</p>
      </div>
    );
  }

  const displayName = contact.name || contact.phone;
  const initials = displayName.charAt(0).toUpperCase();

  return (
    <div className="border-border bg-card nova:w-76 nova:border-border/60 nova:bg-card/72 nova:backdrop-blur-xl flex h-full w-70 flex-col border-l">
      <ScrollArea className="flex-1">
        <div className="p-4">
          {/* Contact Info */}
          <div className="flex flex-col items-center text-center">
            <div className="bg-muted text-foreground nova:ring-4 nova:ring-primary/10 nova:shadow-lg flex h-16 w-16 items-center justify-center rounded-full text-lg font-semibold">
              {contact.avatar_url ? (
                <img
                  src={contact.avatar_url}
                  alt={displayName}
                  className="h-16 w-16 rounded-full object-cover"
                />
              ) : (
                initials
              )}
            </div>
            <h3 className="text-foreground mt-3 text-sm font-semibold">
              {displayName}
            </h3>
            {contact.company && (
              <p className="text-muted-foreground text-xs">{contact.company}</p>
            )}
          </div>

          {/* Phone */}
          <div className="mt-4 space-y-2">
            <button
              onClick={handleCopyPhone}
              className="text-muted-foreground hover:bg-muted flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors"
            >
              <Phone className="text-muted-foreground h-4 w-4" />
              <span className="flex-1 text-left">{contact.phone}</span>
              {copied ? (
                <Check className="text-primary h-3 w-3" />
              ) : (
                <Copy className="text-muted-foreground h-3 w-3" />
              )}
            </button>

            {contact.email && (
              <div className="text-muted-foreground flex items-center gap-2 rounded-lg px-3 py-2 text-sm">
                <Mail className="text-muted-foreground h-4 w-4" />
                <span className="truncate">{contact.email}</span>
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="border-border my-4 border-t" />

          {/* Tags */}
          <div>
            <div className="text-muted-foreground flex items-center gap-2 px-1 text-xs font-medium tracking-wider uppercase">
              <TagIcon className="h-3 w-3" />
              Etiquetas
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {tags.length === 0 ? (
                <p className="text-muted-foreground px-1 text-xs">
                  Nenhuma etiqueta
                </p>
              ) : (
                tags.map((tag) => (
                  <span
                    key={tag.contact_tag_id}
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{
                      backgroundColor: `${tag.color}20`,
                      color: tag.color,
                    }}
                  >
                    {tag.name}
                  </span>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="border-border my-4 border-t" />

          {/* Active Deals */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="text-muted-foreground flex items-center gap-2 px-1 text-xs font-medium tracking-wider uppercase">
                <DollarSign className="h-3 w-3" />
                Negócios ativos
              </div>
              {account && !account.lead_intake_enabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleOpenDealDialog}
                  className="text-primary hover:bg-primary/10 h-7 px-2 text-xs"
                >
                  <Briefcase className="mr-1 h-3 w-3" />
                  Lançar no funil
                </Button>
              )}
            </div>
            <div className="mt-2 space-y-2">
              {deals.length === 0 ? (
                <p className="text-muted-foreground px-1 text-xs">
                  Nenhum negócio
                </p>
              ) : (
                deals.map((deal) => (
                  <div
                    key={deal.id}
                    className="bg-muted nova:border nova:border-border/60 nova:bg-background/45 nova:shadow-sm rounded-lg px-3 py-2"
                  >
                    <p className="text-foreground text-sm font-medium">
                      {deal.title}
                    </p>
                    <div className="text-muted-foreground mt-1 flex items-center justify-between text-xs">
                      <span>
                        {canEditSettings
                          ? `${deal.currency ?? 'BRL'} ${deal.value.toLocaleString()}`
                          : '—'}
                      </span>
                      {deal.stage && (
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[10px]"
                          style={{
                            backgroundColor: `${deal.stage.color}20`,
                            color: deal.stage.color,
                          }}
                        >
                          {deal.stage.name}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="border-border my-4 border-t" />

          <AiConversationInsight conversationId={conversationId} />

          {/* Notes */}
          <div>
            <div className="text-muted-foreground flex items-center gap-2 px-1 text-xs font-medium tracking-wider uppercase">
              <StickyNote className="h-3 w-3" />
              Notas
            </div>
            <div className="mt-2">
              <div className="flex gap-2">
                <textarea
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="Adicionar uma nota..."
                  rows={2}
                  className="border-border bg-muted text-foreground placeholder-muted-foreground focus:border-primary/50 flex-1 resize-none rounded-lg border px-3 py-2 text-xs outline-none"
                />
                <Button
                  size="sm"
                  className="bg-primary hover:bg-primary/90 h-auto px-2"
                  onClick={handleAddNote}
                  disabled={!newNote.trim() || addingNote}
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </div>

              <div className="mt-2 space-y-2">
                {notes.map((note) => (
                  <div
                    key={note.id}
                    className="bg-muted nova:border nova:border-border/60 nova:bg-background/45 rounded-lg px-3 py-2"
                  >
                    <p className="text-muted-foreground text-xs whitespace-pre-wrap">
                      {note.note_text}
                    </p>
                    <p className="text-muted-foreground mt-1 text-[10px]">
                      {format(new Date(note.created_at), 'dd/MM/yyyy HH:mm', {
                        locale: ptBR,
                      })}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </ScrollArea>
      <Dialog open={dealDialogOpen} onOpenChange={setDealDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Lançar contato no funil</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Nome do negócio</Label>
              <Input
                value={dealTitle}
                onChange={(event) => setDealTitle(event.target.value)}
                placeholder="Ex.: Diagnóstico Suzy Diniz"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Funil</Label>
                <select
                  value={dealPipelineId}
                  onChange={(event) => handlePipelineChange(event.target.value)}
                  className="border-input text-foreground focus:border-ring h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none"
                >
                  {pipelines.length === 0 ? (
                    <option value="">Nenhum funil criado</option>
                  ) : (
                    pipelines.map((pipeline) => (
                      <option key={pipeline.id} value={pipeline.id}>
                        {pipeline.name}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="space-y-2">
                <Label>Etapa</Label>
                <select
                  value={dealStageId}
                  onChange={(event) => setDealStageId(event.target.value)}
                  className="border-input text-foreground focus:border-ring h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none"
                >
                  {selectedStages.length === 0 ? (
                    <option value="">Nenhuma etapa</option>
                  ) : (
                    selectedStages.map((stage) => (
                      <option key={stage.id} value={stage.id}>
                        {stage.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {canEditSettings && (
              <div className="space-y-2">
                <Label>Valor estimado</Label>
                <Input
                  type="number"
                  min="0"
                  value={dealValue}
                  onChange={(event) => setDealValue(event.target.value)}
                  placeholder="0"
                />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDealDialogOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={handleCreateDeal}
              disabled={
                creatingDeal ||
                !dealTitle.trim() ||
                !dealPipelineId ||
                !dealStageId
              }
            >
              {creatingDeal ? (
                <Loader2 className="mr-1 h-4 w-4 animate-spin" />
              ) : (
                <Plus className="mr-1 h-4 w-4" />
              )}
              Criar negócio
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
