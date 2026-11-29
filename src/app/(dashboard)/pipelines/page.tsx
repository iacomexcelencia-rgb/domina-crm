'use client';

import { Suspense, useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import type { Pipeline, PipelineStage, Deal, Contact, Tag } from '@/types';
import { PipelineBoard } from '@/components/pipelines/pipeline-board';
import glass from '@/components/pipelines/pipeline-glass.module.css';
import { PipelineSettings } from '@/components/pipelines/pipeline-settings';
import { Lead360Dialog } from '@/components/contacts/contact-detail-view';
import { DealForm } from '@/components/pipelines/deal-form';
import { PipelineAnalytics } from '@/components/pipelines/pipeline-analytics';
import { OutcomeCriteriaManager } from '@/components/pipelines/outcome-criteria-manager';
import { LeadQualityReportDialog } from '@/components/pipelines/lead-quality-report-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  BarChart3,
  ClipboardList,
  GitBranch,
  Plus,
  ChevronDown,
  Settings,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@/hooks/use-can';
import { useAuth } from '@/hooks/use-auth';
import { GatedButton } from '@/components/ui/gated-button';
import { fetchPagedRows } from '@/lib/supabase/fetch-paged';
import { extractDealFinancial } from '@/lib/deals/financials';
import { UUID } from '@/lib/auth/company-context';

// Pipeline creation is admin-class (settings-tier write under
// the new RLS); deal creation is operational and only requires
// agent+. The two CTAs gate on different `useCan` capabilities,
// not on different copy.

// Spec-defined seed — name and color per the product spec.
const SPEC_DEFAULT_STAGES = [
  { name: 'Novo lead', color: '#3b82f6', position: 0 }, // blue
  { name: 'Qualificado', color: '#eab308', position: 1 }, // yellow
  { name: 'Proposta enviada', color: '#f97316', position: 2 }, // orange
  { name: 'Negociação', color: '#8b5cf6', position: 3 }, // purple
  { name: 'Ganho', color: '#22c55e', position: 4 }, // green
  { name: 'Desqualificados', color: '#ef4444', position: 5 }, // red
];

const LEGACY_PIPELINE_NAME_PT: Record<string, string> = {
  'Sales Pipeline': 'Funil de vendas',
};

const LEGACY_STAGE_NAME_PT: Record<string, string> = {
  'New Lead': 'Novo lead',
  Qualified: 'Qualificado',
  'Proposal Sent': 'Proposta enviada',
  Negotiation: 'Negociação',
  Won: 'Ganho',
  Lost: 'Desqualificados',
};

function localizePipelineName<T extends { name: string }>(item: T): T {
  return { ...item, name: LEGACY_PIPELINE_NAME_PT[item.name] ?? item.name };
}

function localizeStageName<T extends { name: string }>(item: T): T {
  return { ...item, name: LEGACY_STAGE_NAME_PT[item.name] ?? item.name };
}

export default function PipelinesPage() {
  return (
    <Suspense fallback={<p role="status" className="text-muted-foreground py-8">Carregando funis…</p>}>
      <PipelinesWorkspace />
    </Suspense>
  );
}

function PipelinesWorkspace() {
  const searchParams = useSearchParams();
  const pipelineParam = searchParams.get('pipeline');
  const dealParam = searchParams.get('deal');
  const linkedPipelineId = pipelineParam && UUID.test(pipelineParam) ? pipelineParam : null;
  const linkedDealId = dealParam && UUID.test(dealParam) ? dealParam : null;
  const autoOpenedDeal = useRef<string | null>(null);
  const supabase = createClient();
  const canEditSettings = useCan('edit-settings');
  const canCreateDeals = useCan('send-messages');
  const { accountId } = useAuth();

  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>('');
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadAttempt, setReloadAttempt] = useState(0);
  const [loadedPipelineId, setLoadedPipelineId] = useState('');

  // Dialog / sheet state
  const [newPipelineOpen, setNewPipelineOpen] = useState(false);
  const [newPipelineName, setNewPipelineName] = useState('');
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [criteriaOpen, setCriteriaOpen] = useState(false);
  const [qualityReportOpen, setQualityReportOpen] = useState(false);

  // Deal form state is lifted here so both the top-bar "Add Deal" and
  // the per-column "+" trigger the same Sheet.
  const [dealFormOpen, setDealFormOpen] = useState(false);
  const [focusedDealId, setFocusedDealId] = useState<string | null>(null);
  const focusedDeal = deals.find((d) => d.id === focusedDealId);
  const [defaultStageId, setDefaultStageId] = useState<string>('');

  // Guard against double-seeding (React StrictMode double-effect in dev).
  const seedAttempted = useRef(false);

  const loadPipelines = useCallback(async () => {
    const { data, error } = await supabase
      .from('pipelines')
      .select('*')
      .order('created_at');
    if (error) {
      console.error('Falha ao carregar funis:', error.message);
      // A failed read is not an empty account. Never seed a new funnel on error.
      throw new Error(
        'Não foi possível carregar os funis. Seus dados não foram alterados.'
      );
    }
    return (data ?? []).map(localizePipelineName);
  }, [supabase]);

  const loadStages = useCallback(
    async (pipelineId: string) => {
      const { data, error } = await supabase
        .from('pipeline_stages')
        .select('*')
        .eq('pipeline_id', pipelineId)
        .order('position');
      if (error)
        throw new Error('Não foi possível carregar as etapas do funil.');
      return (data ?? []).map(localizeStageName);
    },
    [supabase]
  );

  const loadDeals = useCallback(
    async (pipelineId: string) => {
      const data = await fetchPagedRows((from, to) =>
        supabase
          .from('deals')
          .select(
            '*, financial:deal_financials(value, currency), contact:contacts(*, contact_tags(tags(*))), assignee:profiles!deals_assigned_to_fkey(*)'
          )
          .eq('pipeline_id', pipelineId)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(from, to)
      );

      return data.map((row) => {
        const raw = row as unknown as Deal & {
          contact?: Contact & {
            contact_tags?: Array<{ tags: Tag | null }>;
          };
        };
        const financial = extractDealFinancial(raw.financial);
        const hydrated = {
          ...raw,
          value: canEditSettings ? Number(financial?.value ?? 0) : 0,
          currency: financial?.currency ?? raw.currency,
        };
        if (!raw.contact) return hydrated;
        const { contact_tags, ...contact } = raw.contact;
        return {
          ...hydrated,
          contact: {
            ...contact,
            tags: (contact_tags ?? [])
              .map((join) => join.tags)
              .filter((tag): tag is Tag => tag != null),
          },
        };
      });
    },
    [supabase, canEditSettings]
  );

  const seedDefaultPipeline =
    useCallback(async (): Promise<Pipeline | null> => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) return null;
      // pipelines.account_id is NOT NULL post-017 with no DB default.
      if (!accountId) return null;

      const { data: pipeline, error } = await supabase
        .from('pipelines')
        .insert({
          user_id: user.id,
          account_id: accountId,
          name: 'Funil de vendas',
        })
        .select()
        .single();

      if (error || !pipeline) {
        console.error('Falha ao criar funil padrão:', error?.message);
        return null;
      }

      const stagesPayload = SPEC_DEFAULT_STAGES.map((s) => ({
        pipeline_id: pipeline.id,
        name: s.name,
        color: s.color,
        position: s.position,
      }));
      await supabase.from('pipeline_stages').insert(stagesPayload);

      return pipeline as Pipeline;
    }, [supabase, accountId]);

  // Initial load + seed-if-empty
  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        let list = await loadPipelines();

        if (list.length === 0 && canEditSettings && !linkedDealId && !seedAttempted.current) {
          seedAttempted.current = true;
          const seeded = await seedDefaultPipeline();
          if (seeded) list = await loadPipelines();
        }

        if (cancelled) return;
        setPipelines(list);
        if (list.length > 0) {
          setSelectedPipelineId((prev) => {
            if (linkedPipelineId && list.some((p) => p.id === linkedPipelineId)) return linkedPipelineId;
            return prev && list.some((p) => p.id === prev) ? prev : list[0].id;
          });
          if (linkedDealId && linkedPipelineId && !list.some((p) => p.id === linkedPipelineId)) {
            toast.error('O funil desta oportunidade não está disponível nesta empresa.');
          }
        } else {
          setSelectedPipelineId('');
        }
      } catch (error) {
        if (!cancelled)
          setLoadError(
            error instanceof Error
              ? error.message
              : 'Não foi possível carregar os funis.'
          );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    accountId,
    canEditSettings,
    loadPipelines,
    seedDefaultPipeline,
    reloadAttempt,
    linkedDealId,
    linkedPipelineId,
  ]);

  // Load stages + deals whenever selected pipeline changes.
  // Clearing on no-selection is a legitimate sync with URL/prop
  // state; the load completion uses async setters inside promise
  // callbacks (not synchronous in the effect body).
  useEffect(() => {
    if (!selectedPipelineId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStages([]);
      setDeals([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [s, d] = await Promise.all([
          loadStages(selectedPipelineId),
          loadDeals(selectedPipelineId),
        ]);
        if (cancelled) return;
        setStages(s);
        setDeals(d);
        setLoadedPipelineId(selectedPipelineId);
        setLoadError(null);
        if (linkedDealId && selectedPipelineId === linkedPipelineId && autoOpenedDeal.current !== linkedDealId) {
          autoOpenedDeal.current = linkedDealId;
          if (d.some((deal) => deal.id === linkedDealId)) setFocusedDealId(linkedDealId);
          else toast.error('A oportunidade não está mais neste funil. Atualize a fila da Operação 360.');
        }
      } catch {
        if (!cancelled)
          setLoadError(
            'Não foi possível carregar os negócios deste funil. Tente novamente; nenhum card foi alterado.'
          );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedPipelineId, loadStages, loadDeals, reloadAttempt, linkedDealId, linkedPipelineId]);

  const refreshPipelines = useCallback(async () => {
    const list = await loadPipelines();
    setPipelines(list);
    if (list.length === 0) setSelectedPipelineId('');
    else if (!list.some((p) => p.id === selectedPipelineId))
      setSelectedPipelineId(list[0].id);
  }, [loadPipelines, selectedPipelineId]);

  const refreshStages = useCallback(async () => {
    if (!selectedPipelineId) return;
    setStages(await loadStages(selectedPipelineId));
  }, [loadStages, selectedPipelineId]);

  const refreshDeals = useCallback(async () => {
    if (!selectedPipelineId) return;
    setDeals(await loadDeals(selectedPipelineId));
  }, [loadDeals, selectedPipelineId]);

  const handleDealMoved = useCallback(
    async (dealId: string, newStageId: string, note?: string) => {
      const deal = deals.find((item) => item.id === dealId);
      if (!canCreateDeals || !accountId || !deal)
        throw new Error('Negócio indisponível para transferência.');
      // Only the confirmed manual UI calls this additive RPC. Agents keep
      // their existing independent transition paths, without this dialog.
      const { data, error } = await supabase.rpc('move_deal_manually', {
        p_deal_id: dealId,
        p_expected_stage_id: deal.stage_id,
        p_target_stage_id: newStageId,
        p_note: note?.trim() || null,
      });
      if (error) {
        await refreshDeals();
        throw new Error(error.message || 'Não foi possível mover o negócio.');
      }
      if (!data || data.id !== dealId || data.stage_id !== newStageId)
        throw new Error(
          'Não foi possível confirmar a transferência. Atualize o funil.'
        );
      setDeals((prev) =>
        prev.map((item) =>
          item.id === dealId
            ? {
                ...item,
                stage_id: data.stage_id,
                latest_note_text: data.latest_note_text,
                latest_note_at: data.latest_note_at,
              }
            : item
        )
      );
    },
    [supabase, refreshDeals, deals, canCreateDeals, accountId]
  );

  const handleAddDeal = useCallback(
    (stageId?: string) => {
      setFocusedDealId(null);
      setDefaultStageId(stageId ?? stages[0]?.id ?? '');
      setDealFormOpen(true);
    },
    [stages]
  );

  const handleEditDeal = useCallback((deal: Deal) => {
    setFocusedDealId(deal.id);
  }, []);

  async function handleCreatePipeline() {
    const name = newPipelineName.trim();
    if (!name) return;
    setCreating(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      setCreating(false);
      return;
    }
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) {
      toast.error('Seu perfil não está vinculado a uma conta.');
      setCreating(false);
      return;
    }

    const { data: pipeline, error } = await supabase
      .from('pipelines')
      .insert({ user_id: user.id, account_id: accountId, name })
      .select()
      .single();

    if (error || !pipeline) {
      toast.error('Não foi possível criar o funil');
      setCreating(false);
      return;
    }

    const stagesPayload = SPEC_DEFAULT_STAGES.map((s) => ({
      pipeline_id: pipeline.id,
      name: s.name,
      color: s.color,
      position: s.position,
    }));
    await supabase.from('pipeline_stages').insert(stagesPayload);

    setNewPipelineName('');
    setNewPipelineOpen(false);
    setSelectedPipelineId(pipeline.id);
    await refreshPipelines();
    setCreating(false);
    toast.success('Funil criado');
  }

  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId);

  if (loading) {
    return (
      <div className={`${glass.workspace} space-y-6`}>
        <div className="flex items-center justify-between">
          <div className="bg-muted h-8 w-48 animate-pulse rounded" />
          <div className="bg-muted h-9 w-28 animate-pulse rounded-lg" />
        </div>
        <div className="flex gap-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="bg-muted/50 h-96 w-72 animate-pulse rounded-xl"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className={`${glass.workspace} nova:space-y-5 space-y-6`}>
      {/* Header */}
      <div
        className={`${glass.pane} flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3`}
      >
        <div className="flex items-center gap-3">
          {/* Pipeline selector dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger className="border-border bg-card text-foreground hover:bg-muted data-[popup-open]:bg-muted inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors">
              <GitBranch className="text-primary h-4 w-4" />
              <span className="font-semibold">
                {selectedPipeline?.name ?? 'Selecionar funil'}
              </span>
              <ChevronDown className="text-muted-foreground h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-border bg-popover text-popover-foreground w-64"
            >
              {pipelines.length === 0 && (
                <DropdownMenuItem disabled className="text-muted-foreground">
                  Nenhum funil ainda
                </DropdownMenuItem>
              )}
              {pipelines.map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  onClick={() => setSelectedPipelineId(p.id)}
                  className={
                    p.id === selectedPipelineId
                      ? 'text-primary'
                      : 'text-popover-foreground'
                  }
                >
                  <GitBranch className="mr-2 h-3.5 w-3.5" />
                  {p.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator className="bg-border" />
              {selectedPipeline && (
                <DropdownMenuItem
                  onClick={() => setSettingsOpen(true)}
                  className="text-popover-foreground"
                >
                  <Settings className="mr-2 h-3.5 w-3.5" />
                  Gerenciar funis
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="outline"
            onClick={() => setQualityReportOpen(true)}
            disabled={!selectedPipelineId}
            className="border-border bg-card text-foreground hover:bg-muted"
          >
            <BarChart3 className="mr-1 h-4 w-4" />
            Qualidade dos leads
          </Button>
          {canEditSettings && (
            <Button
              variant="outline"
              onClick={() => setCriteriaOpen(true)}
              className="border-border bg-card text-foreground hover:bg-muted"
            >
              <ClipboardList className="mr-1 h-4 w-4" />
              Critérios
            </Button>
          )}
          <GatedButton
            variant="outline"
            canAct={canEditSettings}
            gateReason="criar funis"
            onClick={() => setNewPipelineOpen(true)}
            className="border-border bg-card text-foreground hover:bg-muted"
          >
            <Plus className="mr-1 h-4 w-4" />
            Adicionar funil
          </GatedButton>
          <GatedButton
            canAct={canCreateDeals}
            gateReason="criar negócios"
            disabled={!selectedPipelineId || stages.length === 0}
            onClick={() => handleAddDeal()}
            className={glass.action}
          >
            <Plus className="mr-1 h-4 w-4" />
            Adicionar negócio
          </GatedButton>
        </div>
      </div>

      {/* Board */}
      {loadError ? (
        <div
          role="alert"
          className="border-border rounded-xl border p-5 text-sm"
        >
          <p>{loadError}</p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => setReloadAttempt((value) => value + 1)}
          >
            Tentar novamente
          </Button>
        </div>
      ) : pipelines.length === 0 ? (
        <div className="border-border flex flex-col items-center justify-center rounded-xl border border-dashed py-20">
          <GitBranch className="text-muted-foreground h-12 w-12" />
          <h3 className="text-foreground mt-4 text-lg font-medium">
            Nenhum funil ainda
          </h3>
          <p className="text-muted-foreground mt-2 text-sm">
            Crie um funil para começar a acompanhar negócios
          </p>
          <GatedButton
            canAct={canEditSettings}
            gateReason="criar funis"
            onClick={() => setNewPipelineOpen(true)}
            className="bg-primary text-primary-foreground hover:bg-primary/90 mt-4"
          >
            <Plus className="mr-1 h-4 w-4" />
            Criar funil
          </GatedButton>
        </div>
      ) : loadedPipelineId !== selectedPipelineId ? (
        <p role="status" className="text-muted-foreground py-10 text-sm">
          Carregando negócios do funil…
        </p>
      ) : (
        <>
          <PipelineAnalytics stages={stages} deals={deals} />
          <PipelineBoard
            key={selectedPipelineId}
            stages={stages}
            deals={deals}
            onDealMoved={handleDealMoved}
            onAddDeal={handleAddDeal}
            onEditDeal={handleEditDeal}
          />
        </>
      )}

      {/* New Pipeline Dialog */}
      <Dialog open={newPipelineOpen} onOpenChange={setNewPipelineOpen}>
        <DialogContent className="bg-popover border-border sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              Novo funil
            </DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <Label className="text-muted-foreground">Nome do funil</Label>
            <Input
              value={newPipelineName}
              onChange={(e) => setNewPipelineName(e.target.value)}
              placeholder="Ex.: Vendas corporativas"
              className="bg-muted border-border text-foreground mt-2"
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreatePipeline();
              }}
            />
            <p className="text-muted-foreground mt-2 text-xs">
              As etapas padrão (Novo lead → Ganho) serão criadas
              automaticamente.
            </p>
          </div>
          <DialogFooter className="bg-popover/50 border-border">
            <Button
              variant="outline"
              onClick={() => setNewPipelineOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleCreatePipeline}
              disabled={creating || !newPipelineName.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {creating ? 'Criando...' : 'Criar funil'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pipeline Settings */}
      {selectedPipeline && (
        <PipelineSettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          pipeline={selectedPipeline}
          stages={stages}
          onPipelinesChanged={refreshPipelines}
          onStagesChanged={refreshStages}
          onCreateNewPipeline={() => {
            setSettingsOpen(false);
            setNewPipelineOpen(true);
          }}
        />
      )}

      {focusedDeal && (
        <Lead360Dialog
          open
          onOpenChange={(next) => {
            if (!next) setFocusedDealId(null);
          }}
          contactId={focusedDeal.contact_id}
          initialDeal={{
            ...focusedDeal,
            stage: stages.find((s) => s.id === focusedDeal.stage_id),
          }}
          initialStages={stages}
          onUpdated={refreshDeals}
        />
      )}
      {/* Create a new opportunity directly in the selected stage. */}
      <DealForm
        open={dealFormOpen}
        onOpenChange={setDealFormOpen}
        deal={null}
        pipelineId={selectedPipelineId}
        stages={stages}
        defaultStageId={defaultStageId}
        onSaved={refreshDeals}
      />

      <OutcomeCriteriaManager
        open={criteriaOpen}
        onOpenChange={setCriteriaOpen}
      />

      <LeadQualityReportDialog
        open={qualityReportOpen}
        onOpenChange={setQualityReportOpen}
        pipelineId={selectedPipelineId}
        canConfigure={canEditSettings}
      />
    </div>
  );
}
