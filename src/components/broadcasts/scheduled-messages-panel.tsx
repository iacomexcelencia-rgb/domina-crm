'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { hasManagedScheduling } from '@/lib/product-access/capabilities';
import { useAuth } from '@/hooks/use-auth';
import { previewScheduledText } from '@/lib/scheduled-messages/selection';
import { audienceLabel, operationalStatusLabel } from '@/lib/ui/operational-labels';

type Mode = 'manual' | 'tags' | 'stages' | 'all';
type Choice = { id: string; name: string };
type Contact = Choice & { phone: string | null };
type Stage = Choice & { pipeline_id: string };
type Overview = {
  id: string; body: string; audience_mode: Mode; scheduled_at: string;
  send_interval_minutes: number;
  status: string; total: number; pending: number; queued: number;
  sent: number; failed: number; skipped: number; cancelled: number;
};
type Recipient = {
  id: string; name_snapshot: string; phone_snapshot: string | null;
  status: string; reason: string | null; body_override: string | null;
};
type State = {
  contacts: Contact[]; contactTotal: number; tags: Choice[]; pipelines: Choice[];
  stages: Stage[];
  channels: { id: string; provider_phone: string | null; provider_status: string }[];
  batches: Overview[]; recipients: Recipient[]; recipientTotal: number;
};
type PreviewRow = { id: string; name: string; phone: string | null; reason: string | null };
type Preview = {
  total: number; eligible: number; missingPhone: number; optedOut: number;
  recipients: PreviewRow[];
};
type RecipientStatus = 'all' | 'pending' | 'queued' | 'sent' | 'failed' | 'skipped' | 'cancelled';

function nameNeedsReview(name: string) {
  return !/\p{L}/u.test(name);
}

function localDateTime(minutesFromNow: number) {
  const date = new Date(Date.now() + minutesFromNow * 60_000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function nextDayNineLocal() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(9, 0, 0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function ScheduledMessagesPanel() {
  const { accountId, capabilities, canEditSettings } = useAuth();
  const visible = hasManagedScheduling(accountId, capabilities) && canEditSettings;
  const [state, setState] = useState<State | null>(null);
  const [channelId, setChannelId] = useState('');
  const [mode, setMode] = useState<Mode>('manual');
  const [contactIds, setContactIds] = useState<string[]>([]);
  const [selectedNames, setSelectedNames] = useState<Record<string, string>>({});
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [pipelineId, setPipelineId] = useState('');
  const [stageIds, setStageIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [startNow, setStartNow] = useState(true);
  const [startAt, setStartAt] = useState(() => localDateTime(5));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewPage, setPreviewPage] = useState(0);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [nameEdits, setNameEdits] = useState<Record<string, string>>({});
  const [messageEdits, setMessageEdits] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editingBatch, setEditingBatch] = useState<string | null>(null);
  const [editInterval, setEditInterval] = useState(30);
  const [editStartAt, setEditStartAt] = useState('');
  const [selectedBatch, setSelectedBatch] = useState<string | null>(null);
  const [recipientPage, setRecipientPage] = useState(0);
  const [recipientStatus, setRecipientStatus] = useState<RecipientStatus>('all');
  const autoSelectedBatch = useRef(false);

  const load = useCallback(async () => {
    if (!visible) return;
    const query = new URLSearchParams({ page: String(page), q: search, recipient_page: String(recipientPage) });
    if (selectedBatch) query.set('batch_id', selectedBatch);
    if (recipientStatus !== 'all') query.set('recipient_status', recipientStatus);
    const response = await fetch(`/api/scheduled-messages?${query}`, { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Não foi possível carregar os agendamentos.');
    setState(data as State);
    setChannelId(current => current || (data.channels?.length === 1 ? data.channels[0].id : ''));
    if (!autoSelectedBatch.current && !selectedBatch && data.batches?.length) {
      autoSelectedBatch.current = true;
      setSelectedBatch(data.batches[0].id);
    }
  }, [visible, page, search, selectedBatch, recipientPage, recipientStatus]);

  useEffect(() => {
    if (!visible) return;
    void Promise.resolve().then(load).catch((error) => toast.error(error.message));
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load().catch(() => {});
    }, 30_000);
    return () => clearInterval(timer);
  }, [visible, load]);

  const audience = useMemo(() => ({ mode, contactIds, tagIds, pipelineId: pipelineId || null, stageIds }),
    [mode, contactIds, tagIds, pipelineId, stageIds]);
  useEffect(() => {
    queueMicrotask(() => {
      setPreview(null); setNameEdits({}); setMessageEdits({}); setConfirmed(false);
    });
  }, [audience]);
  const toggle = (id: string, values: string[], setValues: (next: string[]) => void) =>
    setValues(values.includes(id) ? values.filter((value) => value !== id) : [...values, id]);

  function insertNameMarker() {
    const marker = '{nome}';
    const textarea = messageRef.current;
    const start = textarea?.selectionStart ?? message.length;
    const end = textarea?.selectionEnd ?? start;
    const next = message.slice(0, start) + marker + message.slice(end);
    if (next.length > 1000) { toast.error('A mensagem pode ter até 1000 caracteres.'); return; }
    setMessage(next);
    setMessageEdits({});
    setConfirmed(false);
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(start + marker.length, start + marker.length);
    });
  }

  async function post(action: 'preview' | 'create') {
    setBusy(true);
    try {
      const scheduledTime = startNow ? new Date() : new Date(startAt);
      if (action === 'create' && !Number.isFinite(scheduledTime.getTime())) {
        throw new Error('Escolha uma data e hora válidas.');
      }
      if (action === 'create' && !preview) throw new Error('Confira os destinatários antes de agendar.');
      const snapshot = action === 'create' ? Object.fromEntries((preview?.recipients || []).map((recipient) => [
        recipient.id,
        { name: nameEdits[recipient.id] ?? recipient.name, body: messageEdits[recipient.id] ?? null },
      ])) : undefined;
      const response = await fetch('/api/scheduled-messages', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action, ...audience, message, snapshot, channelId,
          startAt: action === 'create' ? scheduledTime.toISOString() : undefined,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Não foi possível salvar o agendamento.');
      if (action === 'preview') {
        setPreview(result as Preview);
        setPreviewPage(0); setReviewOnly(false); setNameEdits({}); setMessageEdits({}); setConfirmed(false);
      } else {
        toast.success('Agendamento criado. Nenhum outro agendamento foi iniciado.');
        setPreview(null); setConfirmed(false); setMessage(''); setContactIds([]); setTagIds([]); setStageIds([]);
        setNameEdits({}); setMessageEdits({});
        await load();
      }
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Erro no agendamento.'); }
    finally { setBusy(false); }
  }

  async function changeBatch(batchId: string, action: 'pause' | 'resume' | 'cancel') {
    if (action === 'cancel' && !window.confirm('Cancelar todos os envios restantes? Uma mensagem já em processamento pode ser entregue.')) return;
    setBusy(true);
    try {
      const response = await fetch('/api/scheduled-messages', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId, action }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Não foi possível alterar o agendamento.');
      toast.success(action === 'pause' ? 'Envios restantes pausados.' : action === 'resume' ? 'Fila retomada.' : 'Envios restantes cancelados.');
      await load();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Erro ao alterar a fila.'); }
    finally { setBusy(false); }
  }

  async function configureBatch(batchId: string) {
    const when = new Date(editStartAt);
    if (!Number.isInteger(editInterval) || editInterval < 2 || editInterval > 1440 ||
      !Number.isFinite(when.getTime()) || when.getTime() < Date.now() - 60_000) {
      toast.error('Informe um intervalo válido e uma data futura.');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/scheduled-messages', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId, action: 'configure', intervalMinutes: editInterval, startAt: when.toISOString() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Não foi possível atualizar o intervalo.');
      toast.success('Intervalo e início atualizados. A fila continua pausada até você clicar em Retomar.');
      setEditingBatch(null);
      await load();
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Erro ao editar o agendamento.'); }
    finally { setBusy(false); }
  }

  if (!visible) return null;
  const stages = (state?.stages || []).filter((stage) => stage.pipeline_id === pipelineId);
  const previewName = contactIds.length ? selectedNames[contactIds[0]] : 'Maria';
  const rendered = previewScheduledText(message, previewName);
  const channel = state?.channels.find(item => item.id === channelId);
  const ready = Boolean(channel);
  const validAudience = mode === 'all' ||
    (mode === 'manual' && contactIds.length > 0) ||
    (mode === 'tags' && tagIds.length > 0) ||
    (mode === 'stages' && pipelineId && stageIds.length > 0);
  const hasNameMarker = /\{(?:nome|primeiro_nome)\}/i.test(message);
  const namesToReview = hasNameMarker ? (preview?.recipients || []).filter((recipient) =>
    !recipient.reason && nameNeedsReview(nameEdits[recipient.id] ?? recipient.name) && !messageEdits[recipient.id],
  ).length : 0;
  const visiblePreviewRows = reviewOnly
    ? (preview?.recipients || []).filter((recipient) => !recipient.reason && nameNeedsReview(recipient.name))
    : (preview?.recipients || []);

  return <div className="space-y-7">
    <header>
      <h1 className="text-foreground text-2xl font-bold">Mensagens agendadas</h1>
      <p className="text-muted-foreground mt-1 text-sm">Escreva, escolha os contatos e programe a fila pelo DOMINA Mirror. Sem modelo Meta.</p>
      <p className="text-muted-foreground mt-1 text-xs">Os envios seguem os horários definidos mesmo com a IA desligada. Use Pausar ou Cancelar para interrompê-los.</p>
    </header>

    <section className="border-border bg-card space-y-5 rounded-xl border p-5">
      <h2 className="text-lg font-semibold">Novo agendamento</h2>
      <div className="space-y-2">
        <label htmlFor="scheduled-channel" className="block text-sm font-medium">WhatsApp que enviará as mensagens</label>
        <select id="scheduled-channel" className="border-input bg-background min-h-10 w-full rounded-md border px-3 text-sm"
          value={channelId} onChange={event => { setChannelId(event.target.value); setConfirmed(false); }}>
          <option value="">Selecione um canal Mirror da sua conta</option>
          {(state?.channels || []).map((item, index) => <option key={item.id} value={item.id}>
            {item.provider_phone || `Canal Mirror ${index + 1} (número não informado)`} · {item.provider_status === 'connected' ? 'conectado' : 'aguardando conexão'}
          </option>)}
        </select>
        {channel && channel.provider_status !== 'connected' && <p className="text-amber-700 text-xs">Você pode preparar o agendamento. A fila só enviará quando este canal estiver conectado.</p>}
      </div>
      <div className="space-y-2">
        <label htmlFor="scheduled-body" className="text-sm font-medium">Mensagem</label>
        <textarea ref={messageRef} id="scheduled-body" className="border-input bg-background w-full rounded-md border p-3 text-sm"
          rows={4} maxLength={1000} value={message} onChange={(event) => {
            setMessage(event.target.value); setMessageEdits({}); setConfirmed(false);
          }}
          placeholder="Ex.: Olá {nome}, tudo bem?" />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={insertNameMarker}>Inserir nome</Button>
          <span className="text-muted-foreground text-xs">Coloque o cursor onde quer o nome. Você também pode digitar {'{nome}'} ou {'{primeiro_nome}'}.</span>
        </div>
        <p className="text-muted-foreground text-xs">{message.length}/1000 caracteres · O texto não recebe frases extras automaticamente.</p>
        <div className="bg-muted/40 rounded-md p-3 text-sm"><strong>Prévia {mode === 'manual' && contactIds.length ? `para ${previewName}` : '(nome de exemplo)'}:</strong> {rendered || 'Sua mensagem aparecerá aqui.'}</div>
      </div>

      <fieldset className="space-y-3"><legend className="text-sm font-medium">Destinatários</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {([['manual', 'Escolher um por um'], ['tags', 'Por etiquetas'], ['stages', 'Por etapa do funil'], ['all', 'Todos os contatos']] as const)
            .map(([value, label]) => <label key={value} className="flex min-h-10 items-center gap-2">
              <input type="radio" name="scheduled-audience" checked={mode === value} onChange={() => setMode(value)} />{label}
            </label>)}
        </div>
        {mode === 'manual' && <div className="space-y-3">
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); setPage(0); void load(); }}>
            <input className="border-input bg-background min-h-10 min-w-0 flex-1 rounded-md border px-3 text-sm"
              aria-label="Buscar contato" placeholder="Buscar por nome ou telefone" value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
            <Button type="submit" variant="outline">Buscar</Button>
          </form>
          <p className="text-muted-foreground text-xs">{state?.contactTotal ?? 0} encontrados · {contactIds.length} selecionados. A seleção continua ao trocar de página.</p>
          <div className="max-h-64 space-y-1 overflow-auto rounded-md border p-2">
            {(state?.contacts || []).map((contact) => <label key={contact.id} className="hover:bg-muted flex min-h-10 items-center gap-3 rounded px-2 text-sm">
              <input type="checkbox" checked={contactIds.includes(contact.id)} onChange={() => {
                toggle(contact.id, contactIds, setContactIds);
                setSelectedNames((current) => ({ ...current, [contact.id]: contact.name || '' }));
              }} />
              <span className="min-w-0 flex-1 truncate">{contact.name || 'Sem nome'}</span>
              <span className="text-muted-foreground text-xs">{contact.phone || 'Sem telefone'}</span>
            </label>)}
          </div>
          <div className="flex items-center gap-3 text-xs"><Button type="button" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
            Página {page + 1}<Button type="button" variant="outline" disabled={(page + 1) * 50 >= (state?.contactTotal || 0)} onClick={() => setPage(page + 1)}>Próxima</Button></div>
        </div>}
        {mode === 'tags' && <div className="grid gap-2 sm:grid-cols-2">
          {(state?.tags || []).map((tag) => <label key={tag.id} className="flex min-h-10 items-center gap-2 rounded border px-3 text-sm">
            <input type="checkbox" checked={tagIds.includes(tag.id)} onChange={() => toggle(tag.id, tagIds, setTagIds)} />{tag.name}</label>)}
        </div>}
        {mode === 'stages' && <div className="space-y-3">
          <select aria-label="Selecionar funil" className="border-input bg-background min-h-10 w-full max-w-md rounded-md border px-3"
            value={pipelineId} onChange={(event) => { setPipelineId(event.target.value); setStageIds([]); }}>
            <option value="">Selecione o funil</option>{(state?.pipelines || []).map((pipeline) => <option key={pipeline.id} value={pipeline.id}>{pipeline.name}</option>)}
          </select>
          <div className="grid gap-2 sm:grid-cols-2">{stages.map((stage) => <label key={stage.id} className="flex min-h-10 items-center gap-2 rounded border px-3 text-sm">
            <input type="checkbox" checked={stageIds.includes(stage.id)} onChange={() => toggle(stage.id, stageIds, setStageIds)} />{stage.name}</label>)}</div>
        </div>}
      </fieldset>

      <div className="space-y-2 text-sm">
        <label className="flex items-center gap-2"><input type="radio" name="scheduled-start" checked={startNow} onChange={() => setStartNow(true)} />Iniciar após confirmação</label>
        <label className="flex items-center gap-2"><input type="radio" name="scheduled-start" checked={!startNow} onChange={() => setStartNow(false)} />Agendar para
          <input type="datetime-local" className="border-input bg-background min-h-10 rounded-md border px-2" value={startAt}
            disabled={startNow} onChange={(event) => setStartAt(event.target.value)} /></label>
        <p className="text-muted-foreground text-xs">Um envio por vez, das 9h às 19h30 no horário de Aracaju; o próximo aguarda ao menos dois minutos após o anterior. Sem conexão, a fila aguarda.</p>
      </div>
      <Button type="button" variant="outline" disabled={busy || !validAudience} onClick={() => void post('preview')}>Conferir seleção</Button>
      {preview && <div className="bg-muted/40 space-y-3 rounded-lg p-4 text-sm">
        <p><strong>{preview.total}</strong> contato(s) selecionado(s) · <strong>{preview.eligible}</strong> apto(s) · {preview.missingPhone} sem telefone · {preview.optedOut} pediu para não receber.</p>
        {namesToReview > 0 && <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
          <strong>{namesToReview} nome(s) precisam de revisão:</strong> há cadastros com apenas número ou símbolo. Corrija o nome ou a mensagem individual antes de confirmar.
        </p>}
        <p className="text-muted-foreground text-xs">Confira a mensagem final de cada contato. O nome abaixo pode ser corrigido; você também pode editar a mensagem inteira só para aquele destinatário. A lista é congelada ao confirmar.</p>
        {hasNameMarker && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={reviewOnly}
          onChange={(event) => { setReviewOnly(event.target.checked); setPreviewPage(0); }} />Mostrar apenas cadastros com nome suspeito ({preview.recipients.filter((recipient) => !recipient.reason && nameNeedsReview(recipient.name)).length})</label>}
        <div className="max-h-[34rem] space-y-3 overflow-y-auto rounded-md border bg-background p-3">
          {visiblePreviewRows.slice(previewPage * 50, previewPage * 50 + 50).map((recipient) => {
            const name = nameEdits[recipient.id] ?? recipient.name;
            const finalText = messageEdits[recipient.id] ?? previewScheduledText(message, name);
            return <div key={recipient.id} className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{recipient.name || recipient.phone || 'Sem nome'}</span>
                <span className="text-muted-foreground text-xs">{recipient.phone || 'Sem telefone'} · {recipient.reason || 'Apto para envio'}</span>
              </div>
              {!recipient.reason && <>
                <label className="block text-xs">Nome usado no marcador
                  <input className="border-input bg-background mt-1 min-h-10 w-full rounded-md border px-2 text-sm"
                    value={name} onChange={(event) => {
                      setNameEdits((current) => ({ ...current, [recipient.id]: event.target.value }));
                      setMessageEdits((current) => {
                        const next = { ...current }; delete next[recipient.id]; return next;
                      });
                      setConfirmed(false);
                    }} />
                </label>
                {hasNameMarker && nameNeedsReview(name) && !messageEdits[recipient.id] && <p className="text-amber-700 text-xs">Nome suspeito: confira antes de enviar ou edite a mensagem final.</p>}
                <label className="block text-xs">Mensagem final para este contato
                  <textarea className="border-input bg-background mt-1 w-full rounded-md border p-2 text-sm"
                    rows={2} maxLength={1000} value={finalText}
                    onChange={(event) => { setMessageEdits((current) => ({ ...current, [recipient.id]: event.target.value })); setConfirmed(false); }} />
                </label>
                {messageEdits[recipient.id] !== undefined && <Button type="button" size="sm" variant="ghost"
                  onClick={() => { setMessageEdits((current) => { const next = { ...current }; delete next[recipient.id]; return next; }); setConfirmed(false); }}>
                  Restaurar mensagem automática</Button>}
              </>}
            </div>;
          })}
        </div>
        {visiblePreviewRows.length > 50 && <div className="flex items-center gap-2 text-xs">
          <Button type="button" size="sm" variant="outline" disabled={previewPage === 0} onClick={() => setPreviewPage(previewPage - 1)}>Anterior</Button>
          Página {previewPage + 1} de {Math.ceil(visiblePreviewRows.length / 50)}
          <Button type="button" size="sm" variant="outline" disabled={(previewPage + 1) * 50 >= visiblePreviewRows.length} onClick={() => setPreviewPage(previewPage + 1)}>Próxima</Button>
        </div>}
        <p className="text-muted-foreground text-xs">As respostas chegam em Conversas, no canal escolhido para o agendamento.</p>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />Conferi a prévia individual e confirmo o agendamento para os {preview.eligible} destinatário(s) aptos.</label>
        <Button type="button" disabled={busy || !ready || !confirmed || !message.trim() ||
          Object.values(messageEdits).some((text) => !text.trim()) || preview.eligible < 1 ||
          (!startNow && !startAt)}
          onClick={() => void post('create')}>Criar agendamento</Button>
        {!ready && <p className="text-amber-700 text-xs">Selecione um canal Mirror da sua conta antes de criar o agendamento.</p>}
      </div>}
    </section>

    <section className="border-border bg-card space-y-3 rounded-xl border p-5">
      <h2 className="text-lg font-semibold">Agendamentos</h2>
      {!state?.batches.length && <p className="text-muted-foreground text-sm">Nenhum agendamento criado.</p>}
      {(state?.batches || []).map((batch) => <div key={batch.id} className="space-y-2 rounded-lg border p-3 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2"><div>
          <p className="font-medium">{batch.body.slice(0, 110)}{batch.body.length > 110 ? '…' : ''}</p>
          <p className="text-muted-foreground text-xs">Início (Aracaju): {new Date(batch.scheduled_at).toLocaleString('pt-BR', { timeZone: 'America/Fortaleza' })} · intervalo mínimo {batch.send_interval_minutes} min · {audienceLabel(batch.audience_mode)} · {operationalStatusLabel(batch.status)}</p>
        </div><div className="flex gap-2">
          {batch.status === 'scheduled' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void changeBatch(batch.id, 'pause')}>Pausar</Button>}
          {batch.status === 'paused' && <Button size="sm" variant="outline" disabled={busy} onClick={() => {
            setEditingBatch(editingBatch === batch.id ? null : batch.id);
            setEditInterval(batch.send_interval_minutes);
            setEditStartAt(nextDayNineLocal());
          }}>Editar ritmo</Button>}
          {batch.status === 'paused' && <Button size="sm" variant="outline" disabled={busy || editingBatch === batch.id} onClick={() => void changeBatch(batch.id, 'resume')}>Retomar</Button>}
          {['scheduled', 'paused'].includes(batch.status) && <Button size="sm" variant="destructive" disabled={busy} onClick={() => void changeBatch(batch.id, 'cancel')}>Cancelar</Button>}
        </div></div>
        {editingBatch === batch.id && <div className="flex flex-wrap items-end gap-3 rounded-md border bg-muted/30 p-3">
          <label className="space-y-1 text-xs">Intervalo mínimo entre envios (minutos)
            <input type="number" min={2} max={1440} step={1} value={editInterval}
              onChange={(event) => setEditInterval(Number(event.target.value))}
              className="border-input bg-background block min-h-10 w-32 rounded-md border px-2 text-sm" />
          </label>
          <label className="space-y-1 text-xs">Retomar a partir de (horário de Aracaju)
            <input type="datetime-local" value={editStartAt} onChange={(event) => setEditStartAt(event.target.value)}
              className="border-input bg-background block min-h-10 rounded-md border px-2 text-sm" />
          </label>
          <Button type="button" size="sm" disabled={busy} onClick={() => void configureBatch(batch.id)}>Salvar ritmo</Button>
          <p className="w-full text-muted-foreground text-xs">O agendamento continua pausado após salvar. Destinatários enviados e pendentes permanecem como estão.</p>
        </div>}
        <p className="text-xs">Total {batch.total} · Aguardando {batch.pending} · Na fila {batch.queued} · Enviados {batch.sent} · Falhas {batch.failed} · Ignorados {batch.skipped} · Cancelados {batch.cancelled}</p>
        <Button type="button" size="sm" variant="ghost" onClick={() => { setSelectedBatch(selectedBatch === batch.id ? null : batch.id); setRecipientPage(0); }}>
          {selectedBatch === batch.id ? 'Ocultar destinatários' : 'Ver destinatários'}</Button>
        {selectedBatch === batch.id && <div className="space-y-2 border-t pt-2">
          <div className="flex flex-wrap gap-1" aria-label="Filtrar destinatários por status">
            {([['all', 'Todos'], ['sent', 'Enviados'], ['failed', 'Falhas'], ['skipped', 'Ignorados'],
              ['pending', 'Aguardando'], ['queued', 'Na fila'], ['cancelled', 'Cancelados']] as const)
              .map(([value, label]) => <Button key={value} type="button" size="sm"
                variant={recipientStatus === value ? 'default' : 'outline'}
                onClick={() => { setRecipientStatus(value); setRecipientPage(0); }}>{label}</Button>)}
          </div>
          <p className="text-muted-foreground text-xs">{state?.recipientTotal || 0} destinatário(s) neste filtro. Lista paginada de 100 em 100.</p>
          {(state?.recipients || []).map((recipient) => <div key={recipient.id} className="flex flex-wrap justify-between gap-2 text-xs">
            <span>{recipient.name_snapshot || recipient.phone_snapshot || 'Contato removido'} · {recipient.phone_snapshot || 'sem telefone'}
              {recipient.body_override ? ' · mensagem ajustada manualmente' : ''}</span>
            <span>{operationalStatusLabel(recipient.status)}{recipient.reason ? ` — ${recipient.reason}` : ''}</span></div>)}
          {(state?.recipientTotal || 0) > 100 && <div className="flex items-center gap-2 pt-2">
            <Button size="sm" variant="outline" disabled={recipientPage === 0} onClick={() => setRecipientPage(recipientPage - 1)}>Anterior</Button>
            <span>Página {recipientPage + 1}</span>
            <Button size="sm" variant="outline" disabled={(recipientPage + 1) * 100 >= (state?.recipientTotal || 0)} onClick={() => setRecipientPage(recipientPage + 1)}>Próxima</Button>
          </div>}
        </div>}
      </div>)}
    </section>
  </div>;
}
