'use client';
import { operationalStatusLabel } from '@/lib/ui/operational-labels';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { SS27_AGENT_BRIEF, SS27_STAGE_NAMES } from '@/lib/event-sales/ss27';

interface ChannelOption { id: string; status: string; phone_number_id: string | null }
interface Operation {
  id: string;
  name: string;
  status: string;
  ai_enabled: boolean;
  outreach_enabled: boolean;
  whatsapp_config_id: string | null;
  agent_brief: string;
  event_url: string;
  pix_url: string;
  card_url: string;
  pix_key: string | null;
  pix_recipient_name: string | null;
  card_quantity_selectable: boolean;
  pix_price: number;
  card_price: number;
  knowledge_text: string;
  commercial_verified_at: string | null;
  stage_ids: Record<string, string>;
}

interface EventDetails {
  event_url: string;
  pix_url: string;
  card_url: string;
  pix_key: string;
  pix_recipient_name: string;
  card_quantity_selectable: boolean;
  pix_price: string;
  card_price: string;
  knowledge_text: string;
}

const emptyDetails: EventDetails = {
  event_url: '', pix_url: '', card_url: '', pix_key: '', pix_recipient_name: '',
  card_quantity_selectable: false, pix_price: '',
  card_price: '', knowledge_text: '',
};

export function Ss27OperationPanel() {
  const { accountId, canEditSettings } = useAuth();
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [channelId, setChannelId] = useState('');
  const [operations, setOperations] = useState<Operation[]>([]);
  const [busy, setBusy] = useState(false);
  const [followupsReady, setFollowupsReady] = useState(false);
  const [hasFabricaPipeline, setHasFabricaPipeline] = useState(false);
  const [agentBrief, setAgentBrief] = useState(SS27_AGENT_BRIEF);
  const [eventDetails, setEventDetails] = useState<EventDetails>(emptyDetails);

  const refresh = useCallback(async () => {
    if (!accountId || !canEditSettings) return;
    const supabase = createClient();
    const [channelResult, pipelineResult, operationResponse] = await Promise.all([
      supabase.from('whatsapp_config')
        .select('id, status, phone_number_id')
        .eq('account_id', accountId).eq('provider', 'baileys'),
      supabase.from('pipelines').select('id')
        .eq('account_id', accountId).eq('name', 'Fábrica de Mentores').limit(1),
      fetch('/api/event-sales/ss27'),
    ]);
    setHasFabricaPipeline(Boolean(pipelineResult.data?.length) && operationResponse.status !== 403);
    const available = (channelResult.data ?? []) as ChannelOption[];
    setChannels(available);
    if (operationResponse.ok) {
      const result = await operationResponse.json();
      setFollowupsReady(result.followups_ready === true);
      const nextOperations = (result.operations ?? []) as Operation[];
      setOperations(nextOperations);
      setAgentBrief(nextOperations[0]?.agent_brief || SS27_AGENT_BRIEF);
      setChannelId(nextOperations[0]?.whatsapp_config_id || '');
      const current = nextOperations[0];
      setEventDetails(current ? {
        event_url: current.event_url,
        pix_url: current.pix_url,
        card_url: current.card_url,
        pix_key: current.pix_key || '',
        pix_recipient_name: current.pix_recipient_name || '',
        card_quantity_selectable: current.card_quantity_selectable === true,
        pix_price: String(current.pix_price),
        card_price: String(current.card_price),
        knowledge_text: current.knowledge_text,
      } : emptyDetails);
    }
  }, [accountId, canEditSettings]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function apply(action: 'create' | 'start_ai' | 'pause' | 'save_prompt' | 'save_event' | 'save_payment' | 'attach_channel', operationId?: string) {
    setBusy(true);
    try {
      const response = await fetch('/api/event-sales/ss27', {
        method: action === 'create' ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'create'
          ? {}
          : { operation_id: operationId, action,
              whatsapp_config_id: action === 'attach_channel' ? channelId : undefined,
              agent_brief: action === 'save_prompt' ? agentBrief : undefined,
              ...(['save_event', 'save_payment'].includes(action) ? eventDetails : {}) }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        toast.error(result.error || 'Não foi possível atualizar a operação.');
        return;
      }
      toast.success(action === 'create' ? 'Operação SS27 preparada em rascunho.'
        : action === 'pause' ? 'Operação pausada.'
        : action === 'save_prompt' ? 'Roteiro do agente salvo.'
        : action === 'save_event' ? 'Dados do evento e links salvos.'
        : action === 'save_payment' ? 'Dados de pagamento atualizados para a Fabi.'
        : action === 'attach_channel' ? 'Canal de atendimento atualizado.'
        : 'IA do SS27 ativada para mensagens recebidas.');
      await refresh();
    } catch {
      toast.error('Não foi possível conectar ao servidor. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  if (!canEditSettings || !hasFabricaPipeline) return null;
  const operation = operations[0];
  const connectedChannels = channels.filter((channel) => channel.status === 'connected');
  return (
    <section className="border-border bg-card mt-6 space-y-3 rounded-xl border p-4">
      <div>
        <h2 className="text-foreground font-semibold">Operação Sergipe Summit 2027</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Configure os dados reais do evento, o roteiro da Fabi e o canal de atendimento. A IA atende mensagens recebidas; envios à base são configurados separadamente em Mensagens agendadas.
        </p>
      </div>
      {!operation ? (
        <Button type="button" variant="outline" disabled={busy}
          onClick={() => void apply('create')}>Preparar operação, sem ativar a IA</Button>
      ) : null}
      <div className="space-y-2 rounded-lg border p-3">
        <label className="text-sm font-semibold" htmlFor="ss27-channel">Canal de atendimento</label>
        <p className="text-muted-foreground text-xs">Use qualquer número DOMINA Mirror conectado nesta conta. Se trocar de número, escolha o novo canal aqui; a IA não depende de um número específico.</p>
        <div className="flex flex-wrap items-center gap-2">
        <select id="ss27-channel" value={channelId}
          onChange={(event) => setChannelId(event.target.value)}
          className="border-input bg-background min-h-11 min-w-52 rounded-md border px-3">
          <option value="">Selecione um canal conectado</option>
          {connectedChannels.map((channel) => (
            <option key={channel.id} value={channel.id}>
              {channel.phone_number_id || `Canal ${channel.id.slice(0, 8)}`}
            </option>
          ))}
        </select>
        {operation ? (
          <Button type="button" variant="outline" disabled={!channelId || busy || operation.whatsapp_config_id === channelId || operation.outreach_enabled}
            onClick={() => void apply('attach_channel', operation.id)}>
            Usar este canal
          </Button>
        ) : null}
        </div>
        {!connectedChannels.length ? <p className="text-amber-700 dark:text-amber-300 text-sm">Nenhum Mirror conectado. <Link href="/settings" className="underline">Conecte um WhatsApp em Configurações</Link> para atender mensagens.</p> : null}
        {operation?.outreach_enabled ? <p className="text-amber-700 dark:text-amber-300 text-xs">Pause os envios em Mensagens agendadas antes de trocar o canal de envio.</p> : null}
      </div>
      <div className="space-y-3 rounded-lg border p-3">
        <div>
          <h3 className="text-sm font-semibold">Informações do evento e pagamento</h3>
          <p className="text-muted-foreground text-xs">A Fabi envia a chave Pix ou o checkout de cartão conforme a escolha do cliente. Salvar estes dados não envia mensagem e não interrompe o atendimento.</p>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-sm">Página oficial
            <input type="url" value={eventDetails.event_url} onChange={(event) => setEventDetails((current) => ({ ...current, event_url: event.target.value }))}
              disabled={!operation || operation.status === 'running'} className="border-input bg-background min-h-11 w-full rounded-md border px-3" />
          </label>
          <div className="hidden md:block" />
          <label className="space-y-1 text-sm">Chave Pix CNPJ
            <input type="text" inputMode="numeric" value={eventDetails.pix_key} onChange={(event) => setEventDetails((current) => ({ ...current, pix_key: event.target.value }))}
              disabled={!operation} className="border-input bg-background min-h-11 w-full rounded-md border px-3" />
          </label>
          <label className="space-y-1 text-sm">Valor Pix (R$)
            <input type="number" min="0.01" step="0.01" value={eventDetails.pix_price} onChange={(event) => setEventDetails((current) => ({ ...current, pix_price: event.target.value }))}
              disabled={!operation} className="border-input bg-background min-h-11 w-full rounded-md border px-3" />
          </label>
          <label className="space-y-1 text-sm">Favorecido do Pix
            <input type="text" value={eventDetails.pix_recipient_name} onChange={(event) => setEventDetails((current) => ({ ...current, pix_recipient_name: event.target.value }))}
              disabled={!operation} className="border-input bg-background min-h-11 w-full rounded-md border px-3" />
          </label>
          <div className="hidden md:block" />
          <label className="space-y-1 text-sm">Link cartão PagBank
            <input type="url" value={eventDetails.card_url} onChange={(event) => setEventDetails((current) => ({ ...current, card_url: event.target.value }))}
              disabled={!operation} className="border-input bg-background min-h-11 w-full rounded-md border px-3" />
          </label>
          <label className="space-y-1 text-sm">Valor cartão (R$)
            <input type="number" min="0.01" step="0.01" value={eventDetails.card_price} onChange={(event) => setEventDetails((current) => ({ ...current, card_price: event.target.value }))}
              disabled={!operation} className="border-input bg-background min-h-11 w-full rounded-md border px-3" />
          </label>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={eventDetails.card_quantity_selectable}
            onChange={(event) => setEventDetails((current) => ({ ...current, card_quantity_selectable: event.target.checked }))}
            disabled={!operation} />
          Confirmei que este checkout permite editar a quantidade antes de pagar.
        </label>
        <p className="text-muted-foreground text-xs">Mantenha os valores acima, a validade da oferta e as condições de parcelamento atualizados nas informações do evento. Pedidos de condições diferentes das aprovadas vão para a equipe.</p>
        {operation ? <Button type="button" variant="outline" disabled={busy || !eventDetails.pix_key || !eventDetails.pix_recipient_name || !eventDetails.card_url}
          onClick={() => void apply('save_payment', operation.id)}>Salvar meios de pagamento</Button> : null}
        <label className="block space-y-1 text-sm" htmlFor="ss27-knowledge">Informações do evento (revise antes de ativar)</label>
        <textarea id="ss27-knowledge" rows={7} value={eventDetails.knowledge_text}
          onChange={(event) => setEventDetails((current) => ({ ...current, knowledge_text: event.target.value }))}
          readOnly={!operation || operation.status === 'running'}
          className="border-input bg-background text-foreground w-full rounded-md border p-3 text-sm leading-relaxed" />
        {operation ? <Button type="button" variant="outline" disabled={busy || operation.status === 'running' || eventDetails.knowledge_text.trim().length < 100}
          onClick={() => void apply('save_event', operation.id)}>Salvar dados do evento</Button> : null}
      </div>
      <div className="space-y-2 rounded-lg border p-3">
        <label className="text-sm font-semibold" htmlFor="ss27-agent-brief">Roteiro da agente Fabi — SS27</label>
        <p className="text-muted-foreground text-xs">Estas instruções são usadas apenas nesta operação. As regras fixas de segurança, pagamento e transferência humana não podem ser removidas aqui.</p>
        <textarea id="ss27-agent-brief" rows={11} value={agentBrief}
          onChange={(event) => setAgentBrief(event.target.value)}
          readOnly={!operation}
          className="border-input bg-background text-foreground w-full rounded-md border p-3 text-sm leading-relaxed" />
        {operation ? (
          <Button type="button" variant="outline" disabled={busy || agentBrief.trim().length < 100}
            onClick={() => void apply('save_prompt', operation.id)}>Salvar roteiro</Button>
        ) : <p className="text-muted-foreground text-xs">Crie o rascunho para salvar ou ajustar este roteiro.</p>}
      </div>
      {operations.map((operation) => (
        <div key={operation.id} className="bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-lg p-3 text-sm">
          <div>
            <p className="font-medium">{operation.name} · {operationalStatusLabel(operation.status)}</p>
            <p className="text-muted-foreground">
              IA: {operation.ai_enabled ? 'ligada' : 'desligada'} · Envios à base: {operation.outreach_enabled ? 'ligados' : 'desligados'}
            </p>
            <p className="text-muted-foreground">Canal do atendimento: {operation.whatsapp_config_id
              ? operationalStatusLabel(channels.find((channel) => channel.id === operation.whatsapp_config_id)?.status ?? 'disconnected')
              : 'Nenhum selecionado'}. A IA ligada depende do canal conectado para responder pelo WhatsApp.</p>
            <p className="text-muted-foreground">
              Retomadas automáticas: {followupsReady && operation.ai_enabled ? 'ativas' : 'inativas'}.
              {' '}Até duas retomadas, após 2h e 20h sem resposta, entre 9h e 20h.
            </p>
            {!operation.whatsapp_config_id ? <p className="text-amber-700 dark:text-amber-300">Selecione um canal conectado para receber atendimento.</p> : null}
            {!operation.commercial_verified_at ? <p className="text-amber-700 dark:text-amber-300">Confira e salve os dados comerciais acima antes de ativar.</p> : null}
            {Object.entries(SS27_STAGE_NAMES).filter(([key]) => !operation.stage_ids?.[key]).length ? (
              <p className="text-amber-700 dark:text-amber-300">
                Etapas pendentes: {Object.entries(SS27_STAGE_NAMES)
                  .filter(([key]) => !operation.stage_ids?.[key])
                  .map(([, name]) => name).join(', ')}.
              </p>
            ) : null}
          </div>
          <div className="flex gap-2">
            {operation.status === 'running' ? (
              <Button type="button" variant="outline" disabled={busy}
                onClick={() => void apply('pause', operation.id)}>Pausar</Button>
            ) : (
              <Button type="button" disabled={busy || !operation.commercial_verified_at || !operation.whatsapp_config_id || operation.whatsapp_config_id !== channelId || !connectedChannels.some((channel) => channel.id === channelId)}
                onClick={() => void apply('start_ai', operation.id)}>Ligar IA para recebidos</Button>
            )}
          </div>
        </div>
      ))}
      <p className="text-muted-foreground text-xs">
        Antes de ligar, salve e ative sua chave na seção Configuração abaixo. O limite de respostas do bot genérico não se aplica à Fabi. Ligar a IA não inicia envios à base: a Fabi atenderá mensagens individuais recebidas no canal selecionado, inclusive de contatos antigos sem atendente atribuído. Você pode testar conversando com esse número; não há lista nem modo de teste para recebidos. Mensagens agendadas são configuradas separadamente.
      </p>
    </section>
  );
}
