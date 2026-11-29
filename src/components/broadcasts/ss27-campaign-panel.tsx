'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';

const OWNER_ACCOUNT = '871ea986-9d9b-4d7b-a0f8-da44687a1de3';
const INITIAL_MESSAGE = 'Oi, {primeiro_nome}! Aqui é da equipe da Suzy Seroa, da Fábrica de Mentores. O Sergipe Summit 2027 será em 23 de janeiro, em Aracaju. Posso te enviar os detalhes dos ingressos por aqui?';
type Audience = 'manual' | 'all' | 'tags';
interface Option { id: string; name: string }
interface ContactOption extends Option { phone: string | null }
interface CampaignState {
  operation: null | { id: string; ai_enabled: boolean; outreach_enabled: boolean; scheduled_start_at: string | null };
  tags: Option[];
  contacts: ContactOption[];
  contactTotal: number;
  workerReady?: boolean;
  counts: { authorizedPending?: number; sent?: number; failed?: number };
}

function defaultStart() {
  const future = new Date(Date.now() + 5 * 60_000);
  return new Date(future.getTime() - future.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function Ss27CampaignPanel({ standalone = false }: { standalone?: boolean }) {
  const { accountId, canEditSettings } = useAuth();
  const visible = accountId === OWNER_ACCOUNT && canEditSettings;
  const [state, setState] = useState<CampaignState | null>(null);
  const [audience, setAudience] = useState<Audience>('manual');
  const [contacts, setContacts] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState(INITIAL_MESSAGE);
  const [start, setStart] = useState(defaultStart);
  const [familyTest, setFamilyTest] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async (requestedPage = page, query = search) => {
    if (!visible) return;
    const params = new URLSearchParams({ page: String(requestedPage), q: query });
    const response = await fetch(`/api/event-sales/ss27/campaign?${params}`, { cache: 'no-store' });
    if (response.ok) setState(await response.json() as CampaignState);
  }, [visible, page, search]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function createDraft() {
    setBusy(true);
    try {
      const response = await fetch('/api/event-sales/ss27', { method: 'POST' });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast.error(result.error || 'Não foi possível preparar a campanha.'); return; }
      toast.success('Rascunho da campanha preparado sem iniciar envios.');
      await refresh();
    } finally { setBusy(false); }
  }

  async function act(action: 'schedule_manual' | 'schedule_all' | 'schedule_tags' | 'pause_outreach') {
    if (!state?.operation) return;
    if (action !== 'pause_outreach' && (!start || !Number.isFinite(new Date(start).getTime()))) {
      toast.error('Escolha data e hora válidas.'); return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/event-sales/ss27/campaign', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operation_id: state.operation.id, action,
          scheduled_start_at: action === 'pause_outreach' ? undefined : new Date(start).toISOString(),
          message: action === 'pause_outreach' ? undefined : message,
          contact_ids: action === 'schedule_manual' ? contacts : [],
          tag_ids: action === 'schedule_tags' ? tags : [],
          family_test_confirmed: action === 'schedule_manual' && contacts.length <= 3 ? familyTest : undefined,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast.error(result.error || 'Não foi possível alterar os envios.'); return; }
      toast.success(action === 'pause_outreach' ? 'Envios pausados.' : `${result.count} destinatário(s) agendado(s).`);
      await refresh();
    } finally { setBusy(false); }
  }

  if (!visible) return null;
  const operation = state?.operation;
  if (!standalone) return <section className="border-border bg-card rounded-xl border p-5" aria-label="Campanhas DOMINA Mirror">
    <h2 className="text-foreground text-lg font-semibold">Campanhas pelo DOMINA Mirror</h2>
    <p className="text-muted-foreground mt-1 text-sm">Escreva a mensagem, selecione contatos, todos ou etiquetas e agende a fila individual. Sem template Meta.</p>
    <p className="text-muted-foreground mt-2 text-xs">IA: {operation?.ai_enabled ? 'ativa' : 'desligada'} · Envios: {operation?.outreach_enabled ? 'agendados/ativos' : 'desligados'} · Enviados: {state?.counts.sent ?? 0}</p>
    {!state?.workerReady ? <p className="text-amber-700 mt-1 text-xs">Fila ainda indisponível; nenhum agendamento pode iniciar.</p> : null}
    <Link href="/broadcasts/new" className={buttonVariants({ className: 'mt-3' })}>Criar campanha Mirror</Link>
  </section>;
  const previewName = state?.contacts.find((contact) => contacts.includes(contact.id))?.name || 'Maria';
  const preview = message.replaceAll('{primeiro_nome}', previewName.trim().split(/\s+/)[0] || 'Maria');
  const ready = Boolean(operation?.ai_enabled && state?.workerReady) && !operation?.outreach_enabled && !busy;
  const toggle = (id: string, current: string[], set: (ids: string[]) => void) =>
    set(current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);

  return <section className={`border-border bg-card space-y-5 rounded-xl border ${standalone ? 'p-6' : 'p-5'}`} aria-label="Campanha pelo DOMINA Mirror">
    <div>
      <h2 className="text-foreground text-xl font-semibold">{standalone ? 'Nova campanha · DOMINA Mirror' : 'Reativação · DOMINA Mirror'}</h2>
      <p className="text-muted-foreground mt-1 text-sm">Texto livre e envio individual pela fila, sem template da API oficial da Meta. A Fabi acompanha as respostas e o funil.</p>
    </div>
    {!operation ? <div className="space-y-2 text-sm">
      <p className="text-muted-foreground">Crie o rascunho sem disparar mensagens. Depois confira o roteiro e o canal em <Link href="/agents" className="underline">Agentes IA</Link>.</p>
      <Button type="button" disabled={busy} onClick={() => void createDraft()}>Criar rascunho Mirror</Button>
    </div> : <>
      <div className="bg-muted/40 rounded-lg p-3 text-sm">
        <p>IA: {operation.ai_enabled ? 'ativa' : 'desligada'} · Envios: {operation.outreach_enabled ? 'agendados/ativos' : 'desligados'}</p>
        <p>Autorizados pendentes: {state?.counts.authorizedPending ?? 0} · Enviados: {state?.counts.sent ?? 0} · Falhas: {state?.counts.failed ?? 0}</p>
        {operation.scheduled_start_at ? <p>Início: {new Date(operation.scheduled_start_at).toLocaleString('pt-BR')}</p> : null}
        {!operation.ai_enabled ? <Link href="/agents" className="text-primary underline">Ativar a Fabi em Agentes IA</Link> : null}
        {!state?.workerReady ? <p className="text-amber-700">Worker de campanhas indisponível. O envio permanece bloqueado até a fila estar online.</p> : null}
      </div>
      <div className="space-y-2">
        <label htmlFor="mirror-message" className="text-sm font-semibold">Mensagem</label>
        <textarea id="mirror-message" rows={5} maxLength={1000} value={message} onChange={(event) => setMessage(event.target.value)}
          className="border-input bg-background w-full rounded-md border p-3 text-sm" />
        <p className="text-muted-foreground text-xs">Use {'{primeiro_nome}'} para personalizar. A opção de não receber novidades é acrescentada automaticamente.</p>
        <p className="bg-muted/40 rounded-md p-3 text-sm"><strong>Prévia:</strong> {preview}<br />
          {!preview.includes('Se preferir não receber novidades, é só me avisar.') ? 'Se preferir não receber novidades, é só me avisar.' : null}</p>
      </div>
      <fieldset className="space-y-3"><legend className="text-sm font-semibold">Público</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {([['manual', 'Escolher um por um'], ['all', 'Todos do CRM'], ['tags', 'Por etiquetas']] as const).map(([key, label]) =>
            <label key={key} className="flex min-h-11 items-center gap-2"><input type="radio" name="mirror-audience" checked={audience === key} onChange={() => setAudience(key)} />{label}</label>)}
        </div>
        {audience === 'manual' ? <div className="space-y-3">
          <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); setPage(0); void refresh(0, search); }}>
            <input aria-label="Buscar contato por nome ou telefone" placeholder="Buscar nome ou telefone" value={search} onChange={(event) => setSearch(event.target.value)}
              className="border-input bg-background min-h-11 min-w-0 flex-1 rounded-md border px-3" />
            <Button type="submit" variant="outline">Buscar</Button>
          </form>
          <p className="text-muted-foreground text-xs">{state?.contactTotal ?? 0} contatos encontrados · {contacts.length} selecionados. A seleção permanece ao mudar de página.</p>
          <div className="max-h-72 space-y-1 overflow-auto rounded-md border p-2">
            {(state?.contacts ?? []).map((contact) => <label key={contact.id} className="hover:bg-muted flex min-h-11 items-center gap-3 rounded px-2 text-sm">
              <input type="checkbox" checked={contacts.includes(contact.id)} disabled={!contact.phone}
                onChange={() => toggle(contact.id, contacts, setContacts)} />
              <span className="flex-1 truncate">{contact.name}</span><span className="text-muted-foreground">{contact.phone || 'Sem telefone'}</span>
            </label>)}
          </div>
          <div className="flex items-center gap-2 text-sm">
            <Button type="button" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
            <span>Página {page + 1}</span>
            <Button type="button" variant="outline" disabled={(page + 1) * 50 >= (state?.contactTotal ?? 0)} onClick={() => setPage(page + 1)}>Próxima</Button>
          </div>
          {contacts.length <= 3 ? <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={familyTest} onChange={(event) => setFamilyTest(event.target.checked)} />
            Confirmo que os até três números escolhidos são meus ou da família para este teste.</label>
            : <p className="text-muted-foreground text-xs">Mais de três contatos exigem autorização prévia registrada para cada destinatário.</p>}
        </div> : null}
        {audience === 'all' ? <p className="text-muted-foreground text-sm">Todos os contatos do CRM entram na seleção; só os que têm autorização de WhatsApp registrada entram na fila.</p> : null}
        {audience === 'tags' ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(state?.tags ?? []).map((tag) => <label key={tag.id} className="flex min-h-11 items-center gap-2 rounded border px-3 text-sm">
            <input type="checkbox" checked={tags.includes(tag.id)} onChange={() => toggle(tag.id, tags, setTags)} />{tag.name}</label>)}
          <p className="text-muted-foreground col-span-full text-xs">Várias etiquetas formam uma única seleção, sem duplicar contatos. Só os autorizados entram na fila.</p>
        </div> : null}
      </fieldset>
      <label className="block space-y-1 text-sm">Iniciar em
        <input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)}
          className="border-input bg-background min-h-11 w-full max-w-xs rounded-md border px-3" /></label>
      <p className="text-muted-foreground text-xs">Envios apenas 09h–20h de Fortaleza, com pelo menos 2 minutos entre mensagens. Fora da janela, a fila aguarda.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!ready || message.trim().length < 20 ||
          (audience === 'manual' && (!contacts.length || (contacts.length <= 3 && !familyTest))) ||
          (audience === 'tags' && !tags.length) ||
          (audience !== 'manual' && !state?.counts.authorizedPending)}
          onClick={() => void act(audience === 'manual' ? 'schedule_manual' : audience === 'tags' ? 'schedule_tags' : 'schedule_all')}>
          Agendar {audience === 'manual' ? `${contacts.length} selecionado(s)` : audience === 'all' ? 'todos autorizados' : 'etiquetas selecionadas'}
        </Button>
        {operation.outreach_enabled ? <Button type="button" variant="destructive" disabled={busy} onClick={() => void act('pause_outreach')}>Pausar envios</Button> : null}
      </div>
    </>}
  </section>;
}
