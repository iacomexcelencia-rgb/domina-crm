'use client';

import { useState, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import type { Contact, Pipeline, PipelineStage } from '@/types';
import { Plus, Briefcase, Loader2 } from 'lucide-react';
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
import { toast } from 'sonner';
import {
  upsertDealFinancial,
} from '@/lib/deals/financials';

const LEGACY_STAGE_NAMES_PT: Record<string, string> = {
  'New Lead': 'Novo lead',
  Qualified: 'Qualificado',
  'Proposal Sent': 'Proposta enviada',
  Negotiation: 'Negociação',
  Won: 'Ganho',
  Lost: 'Perdido',
};

export function LaunchContactDeal({contact, onCreated}: {contact: Contact; onCreated: () => void}) {
  const { accountId, account, defaultCurrency, canEditSettings } = useAuth();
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

  const handleOpenDealDialog = useCallback(() => {
    if (!contact) return;
    setDealTitle(`Oportunidade - ${contact.name || contact.phone}`);
    setDealValue('');
    setDealDialogOpen(true);
    void fetchPipelineOptions();
  }, [contact, fetchPipelineOptions]);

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
    onCreated();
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
    onCreated,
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

  if (!account || account.lead_intake_enabled) return null;
  return (<>
    <Button type="button" size="sm" variant="outline" onClick={handleOpenDealDialog}><Briefcase /> Lançar no funil</Button>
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
    </>
  );
}
