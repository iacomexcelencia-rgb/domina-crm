"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import type {
  Contact,
  Deal,
  ContactNote,
  Pipeline,
  PipelineStage,
  Tag,
} from "@/types";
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
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";

interface ContactSidebarProps {
  contact: Contact | null;
}

const LEGACY_STAGE_NAMES_PT: Record<string, string> = {
  "New Lead": "Novo lead",
  Qualified: "Qualificado",
  "Proposal Sent": "Proposta enviada",
  Negotiation: "Negociação",
  Won: "Ganho",
  Lost: "Perdido",
};

export function ContactSidebar({ contact }: ContactSidebarProps) {
  const { accountId, defaultCurrency } = useAuth();
  const [copied, setCopied] = useState(false);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [tags, setTags] = useState<(Tag & { contact_tag_id: string })[]>([]);
  const [newNote, setNewNote] = useState("");
  const [addingNote, setAddingNote] = useState(false);
  const [dealDialogOpen, setDealDialogOpen] = useState(false);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [dealPipelineId, setDealPipelineId] = useState("");
  const [dealStageId, setDealStageId] = useState("");
  const [dealTitle, setDealTitle] = useState("");
  const [dealValue, setDealValue] = useState("");
  const [creatingDeal, setCreatingDeal] = useState(false);

  const selectedStages = stages.filter(
    (stage) => stage.pipeline_id === dealPipelineId,
  );

  const fetchContactData = useCallback(async () => {
    if (!contact) return;

    const supabase = createClient();

    // Fetch deals, notes, and tags in parallel
    const [dealsRes, notesRes, tagsRes] = await Promise.all([
      supabase
        .from("deals")
        .select("*, stage:pipeline_stages(*)")
        .eq("contact_id", contact.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("contact_notes")
        .select("*")
        .eq("contact_id", contact.id)
        .order("created_at", { ascending: false }),
      supabase
        .from("contact_tags")
        .select("id, tag_id, tags(*)")
        .eq("contact_id", contact.id),
    ]);

    if (dealsRes.data) setDeals(dealsRes.data);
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
  }, [contact]);

  const fetchPipelineOptions = useCallback(async () => {
    const supabase = createClient();
    const [pipelinesRes, stagesRes] = await Promise.all([
      supabase.from("pipelines").select("*").order("created_at"),
      supabase.from("pipeline_stages").select("*").order("position"),
    ]);

    const pipelineRows = (pipelinesRes.data ?? []).map((pipeline) => ({
      ...pipeline,
      name:
        pipeline.name === "Sales Pipeline" ? "Funil de vendas" : pipeline.name,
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
    setDealPipelineId(firstPipeline?.id ?? "");
    setDealStageId(firstStage?.id ?? "");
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
    setDealValue("");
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
      .from("contact_notes")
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
      setNewNote("");
    }
    setAddingNote(false);
  }, [contact, newNote, accountId]);

  const handleCreateDeal = useCallback(async () => {
    if (!contact || !accountId || !dealPipelineId || !dealStageId) return;
    const title = dealTitle.trim();
    if (!title) {
      toast.error("Informe um nome para o negócio");
      return;
    }

    setCreatingDeal(true);
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      toast.error("Você precisa estar autenticado");
      setCreatingDeal(false);
      return;
    }

    const { data: latestConversation } = await supabase
      .from("conversations")
      .select("assigned_agent_id")
      .eq("contact_id", contact.id)
      .order("last_message_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let assignedTo: string | null = null;
    if (latestConversation?.assigned_agent_id) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("id")
        .eq("user_id", latestConversation.assigned_agent_id)
        .eq("account_id", accountId)
        .maybeSingle();
      assignedTo = profile?.id ?? null;
    }

    const { error } = await supabase.from("deals").insert({
      account_id: accountId,
      user_id: user.id,
      contact_id: contact.id,
      pipeline_id: dealPipelineId,
      stage_id: dealStageId,
      assigned_to: assignedTo,
      title,
      value: Number.parseFloat(dealValue) || 0,
      currency: defaultCurrency,
      status: "open",
    });

    if (error) {
      toast.error("Não foi possível criar o negócio");
      setCreatingDeal(false);
      return;
    }

    toast.success("Contato lançado no funil");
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
    fetchContactData,
  ]);

  const handlePipelineChange = useCallback(
    (pipelineId: string) => {
      setDealPipelineId(pipelineId);
      const firstStage = stages.find((stage) => stage.pipeline_id === pipelineId);
      setDealStageId(firstStage?.id ?? "");
    },
    [stages],
  );

  if (!contact) {
    return (
      <div className="flex h-full w-70 items-center justify-center border-l border-border bg-card">
        <p className="text-sm text-muted-foreground">Selecione uma conversa</p>
      </div>
    );
  }

  const displayName = contact.name || contact.phone;
  const initials = displayName.charAt(0).toUpperCase();

  return (
    <div className="flex h-full w-70 flex-col border-l border-border bg-card">
      <ScrollArea className="flex-1">
        <div className="p-4">
          {/* Contact Info */}
          <div className="flex flex-col items-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-muted text-lg font-semibold text-foreground">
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
            <h3 className="mt-3 text-sm font-semibold text-foreground">
              {displayName}
            </h3>
            {contact.company && (
              <p className="text-xs text-muted-foreground">{contact.company}</p>
            )}
          </div>

          {/* Phone */}
          <div className="mt-4 space-y-2">
            <button
              onClick={handleCopyPhone}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted"
            >
              <Phone className="h-4 w-4 text-muted-foreground" />
              <span className="flex-1 text-left">{contact.phone}</span>
              {copied ? (
                <Check className="h-3 w-3 text-primary" />
              ) : (
                <Copy className="h-3 w-3 text-muted-foreground" />
              )}
            </button>

            {contact.email && (
              <div className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <span className="truncate">{contact.email}</span>
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="my-4 border-t border-border" />

          {/* Tags */}
          <div>
            <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <TagIcon className="h-3 w-3" />
              Etiquetas
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {tags.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">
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
          <div className="my-4 border-t border-border" />

          {/* Active Deals */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <DollarSign className="h-3 w-3" />
                Negócios ativos
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleOpenDealDialog}
                className="h-7 px-2 text-xs text-primary hover:bg-primary/10"
              >
                <Briefcase className="mr-1 h-3 w-3" />
                Lançar no funil
              </Button>
            </div>
            <div className="mt-2 space-y-2">
              {deals.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">
                  Nenhum negócio
                </p>
              ) : (
                deals.map((deal) => (
                  <div
                    key={deal.id}
                    className="rounded-lg bg-muted px-3 py-2"
                  >
                    <p className="text-sm font-medium text-foreground">
                      {deal.title}
                    </p>
                    <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        {deal.currency ?? "$"}
                        {deal.value.toLocaleString()}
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
          <div className="my-4 border-t border-border" />

          {/* Notes */}
          <div>
            <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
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
                  className="flex-1 resize-none rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground placeholder-muted-foreground outline-none focus:border-primary/50"
                />
                <Button
                  size="sm"
                  className="h-auto bg-primary px-2 hover:bg-primary/90"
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
                    className="rounded-lg bg-muted px-3 py-2"
                  >
                    <p className="whitespace-pre-wrap text-xs text-muted-foreground">
                      {note.note_text}
                    </p>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      {format(new Date(note.created_at), "dd/MM/yyyy HH:mm", {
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
                  className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus:border-ring"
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
                  className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm text-foreground outline-none focus:border-ring"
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
