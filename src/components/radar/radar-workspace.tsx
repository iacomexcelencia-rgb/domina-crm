'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import {
  AlertCircle,
  ArrowRight,
  AtSign,
  CheckCircle2,
  Clipboard,
  Copy,
  Globe,
  GripVertical,
  Kanban,
  List,
  Loader2,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  Radar,
  RefreshCw,
  Coins,
  History,
  Search,
  Sparkles,
  Target,
  Upload,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  type RadarAiScript,
  type RadarProspect,
  type RadarScriptKind,
  type RadarSnapshot,
  type RadarStage,
} from '@/lib/radar/types';
import { cn } from '@/lib/utils';

type RadarView = 'automatico' | 'manual' | 'quadro' | 'lista' | 'scripts';

const VIEW_ITEMS: Array<{
  id: RadarView;
  label: string;
  icon: typeof Radar;
}> = [
  { id: 'automatico', label: 'Busca IA', icon: Sparkles },
  { id: 'manual', label: 'Manual', icon: Plus },
  { id: 'quadro', label: 'Quadro', icon: Kanban },
  { id: 'lista', label: 'Lista', icon: List },
  { id: 'scripts', label: 'Scripts', icon: MessageSquare },
];

const SCRIPT_KIND_LABEL: Record<RadarScriptKind, string> = {
  abertura: 'Abertura',
  follow_up: 'Follow-up',
  reativacao: 'Reativação',
  agendamento: 'Agendamento',
  personalizado: 'Personalizado',
};

class ClientApiError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ClientApiError';
    this.code = code;
  }
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  };

  if (!response.ok) {
    throw new ClientApiError(
      payload.error ?? 'Não foi possível concluir a ação.',
      payload.code
    );
  }

  return payload as T;
}

export function RadarWorkspace() {
  const { account } = useAuth();
  const [snapshot, setSnapshot] = useState<RadarSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeView, setActiveView] = useState<RadarView>('automatico');
  const [searchTerm, setSearchTerm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [selectedPipelineId, setSelectedPipelineId] = useState('');
  const [selectedDealStageId, setSelectedDealStageId] = useState('');

  const [autoForm, setAutoForm] = useState({
    niche: 'clínicas de estética',
    location: '',
    targetCount: 20,
  });
  const [manualForm, setManualForm] = useState({
    business_name: '',
    contact_name: '',
    phone: '',
    instagram: '',
    website: '',
    niche: '',
    city: '',
    notes: '',
  });
  const [importText, setImportText] = useState('');
  const [scriptForm, setScriptForm] = useState<{
    prospectId: string;
    kind: RadarScriptKind;
    objective: string;
  }>({
    prospectId: '',
    kind: 'abertura',
    objective: '',
  });
  const [copiedScriptId, setCopiedScriptId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    })
  );

  const loadSnapshot = useCallback(async () => {
    try {
      setLoading(true);
      const data = await apiRequest<RadarSnapshot>('/api/radar', {
        method: 'GET',
      });
      setSnapshot(data);
    } catch (err) {
      toast.error(errorMessage(err, 'Não foi possível carregar o Radar.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  useEffect(() => {
    if (!snapshot) return;
    const nextPipeline =
      selectedPipelineId &&
      snapshot.pipelines.some((pipeline) => pipeline.id === selectedPipelineId)
        ? selectedPipelineId
        : (snapshot.pipelines[0]?.id ?? '');
    if (nextPipeline !== selectedPipelineId) {
      setSelectedPipelineId(nextPipeline);
    }
  }, [selectedPipelineId, snapshot]);

  useEffect(() => {
    if (!snapshot) return;
    const stages = snapshot.pipelineStages.filter(
      (stage) => stage.pipeline_id === selectedPipelineId
    );
    const nextStage =
      selectedDealStageId &&
      stages.some((stage) => stage.id === selectedDealStageId)
        ? selectedDealStageId
        : (stages[0]?.id ?? '');
    if (nextStage !== selectedDealStageId) {
      setSelectedDealStageId(nextStage);
    }
  }, [selectedDealStageId, selectedPipelineId, snapshot]);

  const prospects = useMemo(
    () => snapshot?.prospects ?? [],
    [snapshot?.prospects]
  );
  const filteredProspects = useMemo(() => {
    const query = normalize(searchTerm);
    if (!query) return prospects;
    return prospects.filter((prospect) =>
      [
        prospect.business_name,
        prospect.contact_name,
        prospect.phone,
        prospect.whatsapp,
        prospect.instagram,
        prospect.website,
        prospect.niche,
        prospect.city,
      ].some((value) => normalize(value).includes(query))
    );
  }, [prospects, searchTerm]);

  const stageMap = useMemo(() => {
    const map = new Map<string, RadarStage>();
    for (const stage of snapshot?.stages ?? []) map.set(stage.id, stage);
    return map;
  }, [snapshot?.stages]);

  const latestRun = snapshot?.runs[0] ?? null;
  const conversionRate =
    prospects.length > 0
      ? Math.round(
          ((snapshot?.metrics.converted ?? 0) / prospects.length) * 100
        )
      : 0;

  async function handleAutomaticSearch() {
    if (!autoForm.niche.trim() || !autoForm.location.trim()) {
      toast.error('Informe o nicho e a cidade/região para buscar.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await apiRequest<{
        prospects: RadarProspect[];
        duplicates: number;
      }>('/api/radar/discovery', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'automatic',
          niche: autoForm.niche,
          location: autoForm.location,
          targetCount: autoForm.targetCount,
        }),
      });
      toast.success(
        `${result.prospects.length} prospect${
          result.prospects.length === 1 ? '' : 's'
        } salvo${result.prospects.length === 1 ? '' : 's'} no Radar.`
      );
      if (result.duplicates > 0) {
        toast.info(`${result.duplicates} duplicado(s) ignorado(s).`);
      }
      await loadSnapshot();
      setActiveView('quadro');
    } catch (err) {
      if (
        err instanceof ClientApiError &&
        err.code === 'google_places_not_configured'
      ) {
        toast.error(
          'A busca automática precisa da variável GOOGLE_MAPS_API_KEY.'
        );
      } else {
        toast.error(errorMessage(err, 'A busca automática falhou.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleManualCreate() {
    if (!manualForm.business_name.trim()) {
      toast.error('Informe o nome da empresa.');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest<{ prospect: RadarProspect }>('/api/radar/prospects', {
        method: 'POST',
        body: JSON.stringify(manualForm),
      });
      toast.success('Prospect adicionado ao Radar.');
      setManualForm({
        business_name: '',
        contact_name: '',
        phone: '',
        instagram: '',
        website: '',
        niche: '',
        city: '',
        notes: '',
      });
      await loadSnapshot();
      setActiveView('quadro');
    } catch (err) {
      toast.error(errorMessage(err, 'Não foi possível criar o prospect.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleImport() {
    if (!importText.trim()) {
      toast.error('Cole uma lista antes de importar.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await apiRequest<{
        created: RadarProspect[];
        skipped: number;
      }>('/api/radar/discovery', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'import',
          text: importText,
          niche: manualForm.niche,
          city: manualForm.city,
        }),
      });
      toast.success(`${result.created.length} prospect(s) importado(s).`);
      if (result.skipped > 0) {
        toast.info(`${result.skipped} duplicado(s) ignorado(s).`);
      }
      setImportText('');
      await loadSnapshot();
      setActiveView('quadro');
    } catch (err) {
      toast.error(errorMessage(err, 'Não foi possível importar.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    const prospectId = String(event.active.id);
    const stageId = event.over?.id ? String(event.over.id) : '';
    if (!stageId) return;

    const current = snapshot?.prospects.find((p) => p.id === prospectId);
    if (!current || current.stage_id === stageId) return;

    const previous = snapshot;
    setSnapshot((state) =>
      state
        ? {
            ...state,
            prospects: state.prospects.map((prospect) =>
              prospect.id === prospectId
                ? { ...prospect, stage_id: stageId }
                : prospect
            ),
          }
        : state
    );

    try {
      await apiRequest<{ prospect: RadarProspect }>(
        `/api/radar/prospects/${prospectId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ stage_id: stageId }),
        }
      );
    } catch (err) {
      setSnapshot(previous);
      toast.error(errorMessage(err, 'Não foi possível mover o prospect.'));
    }
  }

  async function recordActivity(
    prospectId: string,
    input: { type: string; title: string; body?: string }
  ) {
    try {
      await apiRequest(`/api/radar/prospects/${prospectId}/activity`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    } catch {
      // Activity logging should not block the user's immediate workflow.
    }
  }

  function openWhatsApp(prospect: RadarProspect) {
    const phone = prospect.whatsapp || prospect.phone;
    if (!phone) {
      toast.error('Esse prospect ainda não tem telefone.');
      return;
    }
    const digits = phone.replace(/\D/g, '');
    if (!digits) {
      toast.error('Telefone inválido.');
      return;
    }
    const normalized = digits.length <= 11 ? `55${digits}` : digits;
    const message = prospect.suggested_message
      ? `?text=${encodeURIComponent(prospect.suggested_message)}`
      : '';
    window.open(
      `https://wa.me/${normalized}${message}`,
      '_blank',
      'noopener,noreferrer'
    );
    setSnapshot((state) =>
      state
        ? {
            ...state,
            prospects: state.prospects.map((item) =>
              item.id === prospect.id
                ? { ...item, last_contacted_at: new Date().toISOString() }
                : item
            ),
          }
        : state
    );
    recordActivity(prospect.id, {
      type: 'whatsapp_opened',
      title: 'WhatsApp aberto',
      body: prospect.business_name,
    });
  }

  function openInstagram(prospect: RadarProspect) {
    const handle = normalizeInstagram(prospect.instagram);
    if (!handle) {
      toast.error('Esse prospect ainda não tem Instagram.');
      return;
    }
    window.open(
      `https://instagram.com/${handle}`,
      '_blank',
      'noopener,noreferrer'
    );
    recordActivity(prospect.id, {
      type: 'instagram_opened',
      title: 'Instagram aberto',
      body: `@${handle}`,
    });
  }

  async function convertProspect(prospect: RadarProspect) {
    setSubmitting(true);
    try {
      const result = await apiRequest<{
        prospect: RadarProspect;
        contactId: string;
        dealId: string;
      }>(`/api/radar/prospects/${prospect.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({
          pipelineId: selectedPipelineId,
          stageId: selectedDealStageId,
          currency: 'BRL',
        }),
      });
      setSnapshot((state) =>
        state
          ? {
              ...state,
              prospects: state.prospects.map((item) =>
                item.id === prospect.id ? result.prospect : item
              ),
              metrics: {
                ...state.metrics,
                converted: state.metrics.converted + 1,
              },
            }
          : state
      );
      toast.success('Prospect convertido em contato e negócio.');
    } catch (err) {
      toast.error(errorMessage(err, 'Não foi possível converter.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGenerateScript() {
    setSubmitting(true);
    try {
      const result = await apiRequest<{ script: RadarAiScript }>(
        '/api/radar/scripts',
        {
          method: 'POST',
          body: JSON.stringify(scriptForm),
        }
      );
      setSnapshot((state) =>
        state
          ? {
              ...state,
              scripts: [result.script, ...state.scripts],
            }
          : state
      );
      await copyText(result.script.content);
      setCopiedScriptId(result.script.id);
      toast.success('Script gerado e copiado.');
    } catch (err) {
      toast.error(errorMessage(err, 'Não foi possível gerar o script.'));
    } finally {
      setSubmitting(false);
    }
  }

  if (!snapshot) {
    return <RadarSkeleton />;
  }

  return (
    <div className="space-y-5">
      <div className="nova:relative nova:overflow-hidden nova:rounded-[1.5rem] nova:border nova:border-border/70 glass-panel nova:p-6 nova:shadow-[var(--nova-shadow-lg)] flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-3xl">
          <div className="mb-2 flex items-center gap-2">
            <span className="bg-primary/10 text-primary flex size-9 items-center justify-center rounded-lg">
              <Radar className="size-5" />
            </span>
            <Badge variant="outline" className="border-primary/30 text-primary">
              DOMINA Radar
            </Badge>
          </div>
          <h2 className="text-foreground text-2xl font-semibold tracking-normal">
            Prospecção ativa com IA
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Encontre empresas pelo Google Places, alimente o quadro comercial e
            converta boas oportunidades em contatos e negócios do CRM.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={loadSnapshot} disabled={loading}>
            <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
            Atualizar
          </Button>
          <Button onClick={() => setActiveView('automatico')}>
            <Sparkles className="size-4" />
            Nova busca IA
          </Button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        <MetricTile
          icon={Users}
          label="Prospects no Radar"
          value={String(snapshot?.metrics.totalProspects ?? 0)}
          hint="Total ativo da conta"
        />
        <MetricTile
          icon={Sparkles}
          label="Buscas automáticas"
          value={String(snapshot?.metrics.automaticRuns ?? 0)}
          hint={
            latestRun
              ? `Última: ${runStatusLabel(latestRun.status)}`
              : 'Nenhuma ainda'
          }
        />
        <MetricTile
          icon={Phone}
          label="Contatados"
          value={String(snapshot?.metrics.contacted ?? 0)}
          hint="WhatsApp aberto ou etapa avançada"
        />
        <MetricTile
          icon={ArrowRight}
          label="Convertidos"
          value={String(snapshot?.metrics.converted ?? 0)}
          hint={`${conversionRate}% do Radar`}
        />
        <MetricTile
          icon={Target}
          label="Follow-ups"
          value={String(snapshot?.metrics.pendingFollowUps ?? 0)}
          hint="Próximos retornos pendentes"
        />
      </div>

      {snapshot.credits.enabled ? (
        <Card
          className={cn(
            snapshot.credits.lowBalance &&
              'border-amber-500/30 bg-amber-500/5 ring-amber-500/20'
          )}
        >
          <CardContent className="flex flex-col gap-4 pt-4 lg:flex-row lg:items-center">
            <div className="flex flex-1 items-center gap-3">
              <span className="bg-primary/10 text-primary flex size-10 items-center justify-center rounded-lg">
                <Coins className="size-5" />
              </span>
              <div>
                <p className="text-muted-foreground text-sm">Saldo do Radar</p>
                <p className="text-2xl font-semibold">
                  {snapshot.credits.balance ?? 0} créditos
                </p>
                {snapshot.credits.lowBalance ? (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    {account?.self_service_billing
                      ? 'Saldo baixo. Recarregue para não interromper a prospecção.'
                      : 'Saldo baixo. Fale com a equipe responsável para recarregar.'}
                  </p>
                ) : null}
              </div>
            </div>
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
                <History className="size-4" />
                Ver extrato
              </summary>
              <div className="mt-3 max-h-52 min-w-72 space-y-2 overflow-y-auto">
                {snapshot.credits.ledger.length ? (
                  snapshot.credits.ledger.map((entry) => (
                    <div
                      key={entry.id}
                      className="border-border flex justify-between gap-4 border-b pb-2 text-xs"
                    >
                      <span>
                        {creditEventLabel(entry.eventType)}
                        <span className="text-muted-foreground block">
                          {new Date(entry.createdAt).toLocaleString('pt-BR')}
                        </span>
                      </span>
                      <strong
                        className={
                          entry.creditDelta >= 0
                            ? 'text-emerald-600'
                            : 'text-destructive'
                        }
                      >
                        {entry.creditDelta > 0 ? '+' : ''}
                        {entry.creditDelta}
                      </strong>
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground text-xs">
                    Nenhuma movimentação registrada.
                  </p>
                )}
              </div>
            </details>
            {account?.self_service_billing && (
              <Button render={<Link href="/billing?product=radar_100" />}>
                Adicionar créditos
              </Button>
            )}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-[1fr_auto]">
        <div className="border-border bg-card nova:rounded-2xl nova:border-border/70 nova:bg-card/72 nova:p-1.5 nova:shadow-sm nova:backdrop-blur-xl flex flex-wrap gap-2 rounded-lg border p-1">
          {VIEW_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={cn(
                  'inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                <Icon className="size-4" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="border-border bg-card flex min-w-0 flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <span className="text-muted-foreground">Destino:</span>
          <select
            value={selectedPipelineId}
            onChange={(event) => setSelectedPipelineId(event.target.value)}
            className={selectClassName}
          >
            {snapshot?.pipelines.length ? (
              snapshot.pipelines.map((pipeline) => (
                <option key={pipeline.id} value={pipeline.id}>
                  {pipeline.name}
                </option>
              ))
            ) : (
              <option value="">Crie um funil</option>
            )}
          </select>
          <select
            value={selectedDealStageId}
            onChange={(event) => setSelectedDealStageId(event.target.value)}
            className={selectClassName}
          >
            {snapshot?.pipelineStages
              .filter((stage) => stage.pipeline_id === selectedPipelineId)
              .map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.name}
                </option>
              ))}
          </select>
        </div>
      </div>

      {activeView === 'automatico' ? (
        <AutomaticSearchPanel
          form={autoForm}
          setForm={setAutoForm}
          submitting={submitting}
          snapshot={snapshot}
          onSubmit={handleAutomaticSearch}
        />
      ) : null}

      {activeView === 'manual' ? (
        <ManualAndImportPanel
          manualForm={manualForm}
          setManualForm={setManualForm}
          importText={importText}
          setImportText={setImportText}
          submitting={submitting}
          onManualCreate={handleManualCreate}
          onImport={handleImport}
        />
      ) : null}

      {activeView === 'quadro' ? (
        <div className="space-y-3">
          <SearchBar value={searchTerm} onChange={setSearchTerm} />
          <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
            <div className="overflow-x-auto pb-3">
              <div className="flex min-w-max gap-3">
                {(snapshot?.stages ?? []).map((stage) => (
                  <RadarStageColumn
                    key={stage.id}
                    stage={stage}
                    prospects={filteredProspects.filter(
                      (prospect) => prospect.stage_id === stage.id
                    )}
                    onWhatsApp={openWhatsApp}
                    onInstagram={openInstagram}
                    onConvert={convertProspect}
                    disabled={submitting}
                  />
                ))}
              </div>
            </div>
          </DndContext>
        </div>
      ) : null}

      {activeView === 'lista' ? (
        <ProspectList
          prospects={filteredProspects}
          stages={stageMap}
          searchTerm={searchTerm}
          setSearchTerm={setSearchTerm}
          onWhatsApp={openWhatsApp}
          onInstagram={openInstagram}
          onConvert={convertProspect}
          disabled={submitting}
        />
      ) : null}

      {activeView === 'scripts' ? (
        <ScriptsPanel
          prospects={prospects}
          scripts={snapshot?.scripts ?? []}
          form={scriptForm}
          setForm={setScriptForm}
          submitting={submitting}
          copiedScriptId={copiedScriptId}
          setCopiedScriptId={setCopiedScriptId}
          onGenerate={handleGenerateScript}
        />
      ) : null}
    </div>
  );
}

function AutomaticSearchPanel({
  form,
  setForm,
  submitting,
  snapshot,
  onSubmit,
}: {
  form: { niche: string; location: string; targetCount: number };
  setForm: (form: {
    niche: string;
    location: string;
    targetCount: number;
  }) => void;
  submitting: boolean;
  snapshot: RadarSnapshot | null;
  onSubmit: () => void;
}) {
  return (
    <Card>
      <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="text-primary size-5" />
            Feira automática pela IA
          </CardTitle>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm">
            Informe nicho e região. O DOMINA consulta o Google Places pelo
            servidor, remove duplicados e salva os prospects direto no quadro.
          </p>
        </div>
        <CapabilityBadge snapshot={snapshot} />
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 lg:grid-cols-[1fr_1fr_180px_auto]">
          <div className="space-y-2">
            <Label htmlFor="radar-niche">Nicho</Label>
            <Input
              id="radar-niche"
              value={form.niche}
              onChange={(event) =>
                setForm({ ...form, niche: event.target.value })
              }
              placeholder="Ex.: clínicas de estética"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="radar-location">Cidade ou região</Label>
            <Input
              id="radar-location"
              value={form.location}
              onChange={(event) =>
                setForm({ ...form, location: event.target.value })
              }
              placeholder="Ex.: Aracaju, SE"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="radar-count">Quantidade</Label>
            <Input
              id="radar-count"
              type="number"
              min={1}
              max={
                snapshot?.credits.enabled
                  ? Math.max(1, Math.min(60, snapshot.credits.balance ?? 0))
                  : 60
              }
              value={form.targetCount}
              onChange={(event) =>
                setForm({
                  ...form,
                  targetCount: Number(event.target.value) || 20,
                })
              }
            />
          </div>
          <div className="flex items-end">
            <Button
              size="lg"
              onClick={onSubmit}
              disabled={
                submitting ||
                (snapshot?.credits.enabled &&
                  (snapshot.credits.balance ?? 0) <= 0)
              }
              className="w-full lg:w-auto"
            >
              {submitting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Search className="size-4" />
              )}
              Buscar e salvar
            </Button>
          </div>
        </div>

        {!snapshot?.capabilities.googlePlacesConfigured ? (
          <div className="flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <p>
              A estrutura está pronta. Para ativar a busca automática real,
              configure `GOOGLE_MAPS_API_KEY` no ambiente do servidor.
            </p>
          </div>
        ) : null}

        <div className="grid gap-3 md:grid-cols-3">
          <QuickUseCase
            niche="odontologia"
            city="Fortaleza"
            setForm={setForm}
          />
          <QuickUseCase
            niche="clínicas de estética"
            city="Aracaju"
            setForm={setForm}
          />
          <QuickUseCase
            niche="escolas particulares"
            city="Salvador"
            setForm={setForm}
          />
        </div>
      </CardContent>
    </Card>
  );
}

function QuickUseCase({
  niche,
  city,
  setForm,
}: {
  niche: string;
  city: string;
  setForm: (form: {
    niche: string;
    location: string;
    targetCount: number;
  }) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => setForm({ niche, location: city, targetCount: 20 })}
      className="border-border bg-background hover:bg-muted rounded-lg border p-3 text-left transition-colors"
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        <MapPin className="text-primary size-4" />
        {city}
      </div>
      <p className="text-muted-foreground mt-1 text-xs">{niche}</p>
    </button>
  );
}

function creditEventLabel(
  event: RadarSnapshot['credits']['ledger'][number]['eventType']
) {
  return {
    grant: 'Créditos concedidos',
    reserve: 'Reserva para pesquisa',
    consume: 'Leads entregues',
    release: 'Reserva devolvida',
    expire: 'Créditos expirados',
    refund: 'Estorno',
    adjustment: 'Ajuste',
  }[event];
}

function ManualAndImportPanel({
  manualForm,
  setManualForm,
  importText,
  setImportText,
  submitting,
  onManualCreate,
  onImport,
}: {
  manualForm: {
    business_name: string;
    contact_name: string;
    phone: string;
    instagram: string;
    website: string;
    niche: string;
    city: string;
    notes: string;
  };
  setManualForm: (form: {
    business_name: string;
    contact_name: string;
    phone: string;
    instagram: string;
    website: string;
    niche: string;
    city: string;
    notes: string;
  }) => void;
  importText: string;
  setImportText: (value: string) => void;
  submitting: boolean;
  onManualCreate: () => void;
  onImport: () => void;
}) {
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_0.9fr]">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plus className="text-primary size-5" />
            Adicionar prospect manual
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <Field
              label="Empresa"
              value={manualForm.business_name}
              onChange={(value) =>
                setManualForm({ ...manualForm, business_name: value })
              }
              placeholder="Nome da empresa"
            />
            <Field
              label="Contato"
              value={manualForm.contact_name}
              onChange={(value) =>
                setManualForm({ ...manualForm, contact_name: value })
              }
              placeholder="Pessoa de referência"
            />
            <Field
              label="Telefone/WhatsApp"
              value={manualForm.phone}
              onChange={(value) =>
                setManualForm({ ...manualForm, phone: value })
              }
              placeholder="(00) 00000-0000"
            />
            <Field
              label="Instagram"
              value={manualForm.instagram}
              onChange={(value) =>
                setManualForm({ ...manualForm, instagram: value })
              }
              placeholder="@empresa"
            />
            <Field
              label="Nicho"
              value={manualForm.niche}
              onChange={(value) =>
                setManualForm({ ...manualForm, niche: value })
              }
              placeholder="Segmento"
            />
            <Field
              label="Cidade"
              value={manualForm.city}
              onChange={(value) =>
                setManualForm({ ...manualForm, city: value })
              }
              placeholder="Cidade/UF"
            />
          </div>
          <Field
            label="Site"
            value={manualForm.website}
            onChange={(value) =>
              setManualForm({ ...manualForm, website: value })
            }
            placeholder="https://..."
          />
          <div className="space-y-2">
            <Label htmlFor="manual-notes">Observações</Label>
            <Textarea
              id="manual-notes"
              value={manualForm.notes}
              onChange={(event) =>
                setManualForm({ ...manualForm, notes: event.target.value })
              }
              placeholder="Contexto, dor provável, origem ou próxima ação."
            />
          </div>
          <Button onClick={onManualCreate} disabled={submitting}>
            {submitting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Plus />
            )}
            Salvar prospect
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Upload className="text-primary size-5" />
            Importar lista copiada
          </CardTitle>
          <p className="text-muted-foreground text-sm">
            Use uma linha por empresa. Formato aceito: empresa, telefone,
            instagram, site, cidade, nicho.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            className="min-h-56"
            placeholder={
              'Clínica Alfa, 79999999999, @clinicaalfa, clinica.com, Aracaju, estética\nEmpresa Beta, 85999999999'
            }
          />
          <Button variant="outline" onClick={onImport} disabled={submitting}>
            {submitting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload />
            )}
            Importar para o Radar
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

function RadarStageColumn({
  stage,
  prospects,
  onWhatsApp,
  onInstagram,
  onConvert,
  disabled,
}: {
  stage: RadarStage;
  prospects: RadarProspect[];
  onWhatsApp: (prospect: RadarProspect) => void;
  onInstagram: (prospect: RadarProspect) => void;
  onConvert: (prospect: RadarProspect) => void;
  disabled: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });

  return (
    <section
      ref={setNodeRef}
      className={cn(
        'bg-card flex min-h-[520px] w-[286px] shrink-0 flex-col rounded-lg border transition-colors',
        isOver ? 'border-primary bg-primary/5' : 'border-border'
      )}
    >
      <div
        className="h-1 rounded-t-lg"
        style={{ backgroundColor: stage.color }}
      />
      <div className="border-border flex items-center justify-between gap-3 border-b px-3 py-3">
        <div className="min-w-0">
          <h3 className="text-foreground truncate text-sm font-semibold">
            {stage.name}
          </h3>
          <p className="text-muted-foreground text-xs">
            {prospects.length} prospect{prospects.length === 1 ? '' : 's'}
          </p>
        </div>
        <span className="bg-muted flex size-6 items-center justify-center rounded-full text-xs font-semibold">
          {prospects.length}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-2">
        {prospects.length === 0 ? (
          <div className="border-border text-muted-foreground flex min-h-32 flex-1 items-center justify-center rounded-lg border border-dashed text-center text-xs">
            Solte prospects aqui
          </div>
        ) : (
          prospects.map((prospect) => (
            <RadarProspectCard
              key={prospect.id}
              prospect={prospect}
              onWhatsApp={onWhatsApp}
              onInstagram={onInstagram}
              onConvert={onConvert}
              disabled={disabled}
            />
          ))
        )}
      </div>
    </section>
  );
}

function RadarProspectCard({
  prospect,
  onWhatsApp,
  onInstagram,
  onConvert,
  disabled,
}: {
  prospect: RadarProspect;
  onWhatsApp: (prospect: RadarProspect) => void;
  onInstagram: (prospect: RadarProspect) => void;
  onConvert: (prospect: RadarProspect) => void;
  disabled: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id: prospect.id });

  return (
    <article
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn(
        'border-border bg-background rounded-lg border p-3 shadow-sm transition-shadow',
        isDragging && 'opacity-60 shadow-lg'
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          aria-label="Arrastar prospect"
          className="text-muted-foreground hover:bg-muted mt-0.5 cursor-grab rounded p-1 active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
        <div className="min-w-0 flex-1">
          <h4 className="text-foreground line-clamp-2 text-sm font-semibold">
            {prospect.business_name}
          </h4>
          <p className="text-muted-foreground mt-1 truncate text-xs">
            {[prospect.niche, prospect.city].filter(Boolean).join(' · ') ||
              'Sem segmento informado'}
          </p>
        </div>
        {prospect.converted_at ? (
          <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
        ) : null}
      </div>

      {prospect.ai_summary ? (
        <p className="text-muted-foreground mt-3 line-clamp-3 text-xs leading-5">
          {prospect.ai_summary}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge variant="outline">{prospect.source_label ?? 'Manual'}</Badge>
        <Badge variant="secondary">{prospect.confidence_score}% fit</Badge>
      </div>

      <div className="mt-3 grid grid-cols-4 gap-1">
        <Button
          variant="outline"
          size="icon-sm"
          title="Abrir WhatsApp"
          onClick={() => onWhatsApp(prospect)}
        >
          <Phone className="size-4" />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          title="Abrir Instagram"
          onClick={() => onInstagram(prospect)}
        >
          <AtSign className="size-4" />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          title="Abrir site"
          disabled={!prospect.website}
          onClick={() =>
            prospect.website &&
            window.open(prospect.website, '_blank', 'noopener,noreferrer')
          }
        >
          <Globe className="size-4" />
        </Button>
        <Button
          variant="default"
          size="icon-sm"
          title="Converter em negócio"
          disabled={disabled || Boolean(prospect.converted_at)}
          onClick={() => onConvert(prospect)}
        >
          <ArrowRight className="size-4" />
        </Button>
      </div>
    </article>
  );
}

function ProspectList({
  prospects,
  stages,
  searchTerm,
  setSearchTerm,
  onWhatsApp,
  onInstagram,
  onConvert,
  disabled,
}: {
  prospects: RadarProspect[];
  stages: Map<string, RadarStage>;
  searchTerm: string;
  setSearchTerm: (value: string) => void;
  onWhatsApp: (prospect: RadarProspect) => void;
  onInstagram: (prospect: RadarProspect) => void;
  onConvert: (prospect: RadarProspect) => void;
  disabled: boolean;
}) {
  return (
    <div className="space-y-3">
      <SearchBar value={searchTerm} onChange={setSearchTerm} />
      <div className="border-border bg-card overflow-x-auto rounded-lg border">
        <div className="min-w-[860px]">
          <div className="border-border text-muted-foreground grid grid-cols-[1.3fr_0.8fr_0.7fr_0.7fr_160px] gap-3 border-b px-4 py-3 text-xs font-semibold uppercase">
            <span>Empresa</span>
            <span>Nicho</span>
            <span>Etapa</span>
            <span>Origem</span>
            <span className="text-right">Ações</span>
          </div>
          {prospects.length === 0 ? (
            <div className="text-muted-foreground flex h-44 items-center justify-center text-sm">
              Nenhum prospect encontrado.
            </div>
          ) : (
            prospects.map((prospect) => (
              <div
                key={prospect.id}
                className="border-border grid grid-cols-[1.3fr_0.8fr_0.7fr_0.7fr_160px] items-center gap-3 border-b px-4 py-3 text-sm last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="text-foreground truncate font-medium">
                    {prospect.business_name}
                  </p>
                  <p className="text-muted-foreground truncate text-xs">
                    {prospect.phone ||
                      prospect.instagram ||
                      prospect.website ||
                      'Sem contato'}
                  </p>
                </div>
                <span className="text-muted-foreground truncate">
                  {prospect.niche ?? 'Não informado'}
                </span>
                <span className="text-muted-foreground truncate">
                  {stages.get(prospect.stage_id)?.name ?? 'Sem etapa'}
                </span>
                <span className="text-muted-foreground truncate">
                  {prospect.source_label ?? prospect.source_type}
                </span>
                <div className="flex justify-end gap-1">
                  <Button
                    variant="outline"
                    size="icon-sm"
                    title="WhatsApp"
                    onClick={() => onWhatsApp(prospect)}
                  >
                    <Phone />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    title="Instagram"
                    onClick={() => onInstagram(prospect)}
                  >
                    <AtSign />
                  </Button>
                  <Button
                    size="icon-sm"
                    title="Converter"
                    disabled={disabled || Boolean(prospect.converted_at)}
                    onClick={() => onConvert(prospect)}
                  >
                    <ArrowRight />
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function ScriptsPanel({
  prospects,
  scripts,
  form,
  setForm,
  submitting,
  copiedScriptId,
  setCopiedScriptId,
  onGenerate,
}: {
  prospects: RadarProspect[];
  scripts: RadarAiScript[];
  form: { prospectId: string; kind: RadarScriptKind; objective: string };
  setForm: (form: {
    prospectId: string;
    kind: RadarScriptKind;
    objective: string;
  }) => void;
  submitting: boolean;
  copiedScriptId: string | null;
  setCopiedScriptId: (id: string | null) => void;
  onGenerate: () => void;
}) {
  async function copyScript(script: RadarAiScript) {
    await copyText(script.content);
    setCopiedScriptId(script.id);
    toast.success('Script copiado.');
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[420px_1fr]">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clipboard className="text-primary size-5" />
            Gerador de abordagem
          </CardTitle>
          <p className="text-muted-foreground text-sm">
            Crie mensagens curtas para WhatsApp a partir do contexto do
            prospect.
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <Label>Prospect</Label>
            <select
              value={form.prospectId}
              onChange={(event) =>
                setForm({ ...form, prospectId: event.target.value })
              }
              className={selectClassName}
            >
              <option value="">Mensagem genérica</option>
              {prospects.map((prospect) => (
                <option key={prospect.id} value={prospect.id}>
                  {prospect.business_name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label>Tipo</Label>
            <select
              value={form.kind}
              onChange={(event) =>
                setForm({
                  ...form,
                  kind: event.target.value as RadarScriptKind,
                })
              }
              className={selectClassName}
            >
              {(Object.keys(SCRIPT_KIND_LABEL) as RadarScriptKind[]).map(
                (kind) => (
                  <option key={kind} value={kind}>
                    {SCRIPT_KIND_LABEL[kind]}
                  </option>
                )
              )}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="script-objective">Objetivo opcional</Label>
            <Textarea
              id="script-objective"
              value={form.objective}
              onChange={(event) =>
                setForm({ ...form, objective: event.target.value })
              }
              placeholder="Ex.: gerar curiosidade para uma demonstração rápida."
            />
          </div>
          <Button onClick={onGenerate} disabled={submitting}>
            {submitting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Sparkles />
            )}
            Gerar e copiar
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-3">
        {scripts.length === 0 ? (
          <div className="border-border bg-card text-muted-foreground flex min-h-72 items-center justify-center rounded-lg border border-dashed text-center text-sm">
            Nenhum script gerado ainda.
          </div>
        ) : (
          scripts.map((script) => (
            <div
              key={script.id}
              className="border-border bg-card rounded-lg border p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-foreground text-sm font-semibold">
                    {script.title}
                  </h3>
                  <p className="text-muted-foreground text-xs">
                    {SCRIPT_KIND_LABEL[script.kind]}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => copyScript(script)}
                >
                  {copiedScriptId === script.id ? (
                    <CheckCircle2 className="size-4" />
                  ) : (
                    <Copy className="size-4" />
                  )}
                  Copiar
                </Button>
              </div>
              <p className="text-muted-foreground mt-3 text-sm leading-6 whitespace-pre-wrap">
                {script.content}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function MetricTile({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Users;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="border-border bg-card rounded-lg border p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-muted-foreground text-xs font-semibold uppercase">
          {label}
        </p>
        <span className="bg-primary/10 text-primary flex size-8 items-center justify-center rounded-lg">
          <Icon className="size-4" />
        </span>
      </div>
      <p className="text-foreground mt-2 text-2xl font-semibold">{value}</p>
      <p className="text-muted-foreground mt-1 truncate text-xs">{hint}</p>
    </div>
  );
}

function CapabilityBadge({ snapshot }: { snapshot: RadarSnapshot | null }) {
  const placesReady = snapshot?.capabilities.googlePlacesConfigured;
  const aiReady = snapshot?.capabilities.aiConfigured;
  return (
    <div className="flex flex-wrap gap-2">
      <Badge
        variant={placesReady ? 'secondary' : 'outline'}
        className={placesReady ? 'text-emerald-600' : 'text-amber-600'}
      >
        {placesReady ? <CheckCircle2 /> : <AlertCircle />}
        Google Places
      </Badge>
      <Badge
        variant={aiReady ? 'secondary' : 'outline'}
        className={aiReady ? 'text-emerald-600' : 'text-muted-foreground'}
      >
        {aiReady ? <CheckCircle2 /> : <Sparkles />}
        IA do DOMINA
      </Badge>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const id = label.toLowerCase().replace(/\s+/g, '-');
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

function SearchBar({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative">
      <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 pl-9"
        placeholder="Buscar por empresa, nicho, cidade, telefone..."
      />
    </div>
  );
}

function RadarSkeleton() {
  return (
    <div className="space-y-5">
      <div className="bg-muted h-24 animate-pulse rounded-lg" />
      <div className="grid gap-3 md:grid-cols-5">
        {[1, 2, 3, 4, 5].map((item) => (
          <div key={item} className="bg-muted h-28 animate-pulse rounded-lg" />
        ))}
      </div>
      <div className="bg-muted h-96 animate-pulse rounded-lg" />
    </div>
  );
}

function normalize(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normalizeInstagram(value: string | null): string {
  if (!value) return '';
  return value
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .replace(/\/$/, '')
    .trim();
}

function runStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    queued: 'na fila',
    running: 'rodando',
    completed: 'concluída',
    failed: 'falhou',
  };
  return labels[status] ?? status;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

async function copyText(text: string) {
  await navigator.clipboard.writeText(text);
}

const selectClassName =
  'h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50';
