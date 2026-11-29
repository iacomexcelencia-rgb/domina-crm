'use client';

import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/ai/types';
import { SIMULATOR_STAGES, type SimulatorState } from '@/lib/event-sales/simulator-types';
import { Button } from '@/components/ui/button';

type Result = {
  state: SimulatorState; bubbles: string[]; summary: string; handoff: boolean;
  followupsEligible: boolean; notice: string | null;
  configuration: { provider: string; model: string; liveEnabled: boolean };
  deal?: { title?: string; value: number };
};

export function FabiSimulator() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newPaidLead, setNewPaidLead] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }); }, [messages, busy]);

  async function send(contentType = 'text') {
    const content = contentType === 'document' ? '[documento: simulação de comprovante, sem arquivo real]' : draft.trim();
    if (!content || busy || result?.state.stopped) return;
    const history: ChatMessage[] = [...messages, { role: 'user', content }];
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/event-sales/simulator', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history.slice(-80), state: result?.state, contentType, newPaidLead }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível simular a resposta.');
      setResult(data);
      setMessages([...history, ...data.bubbles.map((text: string) => ({ role: 'assistant' as const, content: text }))]);
      if (contentType === 'text') setDraft('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Erro no simulador.'); }
    finally { setBusy(false); }
  }

  return <section className="space-y-4" aria-label="Simulador real da Fabi">
    <header className="space-y-2">
      <h2 className="text-lg font-semibold">Simulador da Fabi</h2>
      <p className="text-muted-foreground text-sm">Usa o roteiro, os dados do evento e o mesmo motor de atendimento salvo na sua conta. Salve suas alterações na configuração antes de testar.</p>
      <p className="rounded-lg border bg-muted/30 p-3 text-sm">Não envia WhatsApp, não cria contatos ou negócios e não programa follow-ups. O card abaixo é virtual e considera a resposta entregue. Conexão, pausas humanas e entrega real precisam ser verificadas no atendimento.</p>
    </header>
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={newPaidLead} disabled={busy || messages.length > 0}
        onChange={event => setNewPaidLead(event.target.checked)} />
      Simular novo contato de tráfego pago
    </label>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="min-w-0 rounded-xl border bg-card p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <strong className="text-sm">Conversa de simulação</strong>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => { setMessages([]); setResult(null); setDraft(''); setError(''); }}>Nova simulação</Button>
        </div>
        <div className="h-80 space-y-3 overflow-y-auto pr-2" role="log" aria-live="polite">
          {!messages.length && <p className="text-muted-foreground text-sm">Digite como um cliente, por exemplo: “Oi, quero 4 ingressos no Pix”.</p>}
          {messages.map((m, i) => <div key={i} className={`max-w-[90%] whitespace-pre-wrap break-words rounded-xl p-3 text-sm ${m.role === 'user' ? 'bg-primary text-primary-foreground ml-auto' : 'bg-muted'}`}>
            <span className="mb-1 block text-xs opacity-70">{m.role === 'user' ? 'Cliente simulado' : 'Fabi'}</span>{m.content}
          </div>)}
          {busy && <p className="text-muted-foreground text-sm">Fabi está preparando a resposta…</p>}
          <div ref={bottom} />
        </div>
        {error && <p role="alert" className="my-2 text-sm text-destructive">{error} Nada foi enviado ao WhatsApp; você pode tentar novamente.</p>}
        {result?.notice && <p className="my-2 text-sm">{result.notice}</p>}
        {result?.state.stopped && <p className="my-2 rounded border p-3 text-sm">{result.handoff ? 'Encaminhado para atendimento humano. A Fabi não continuaria respondendo automaticamente.' : 'Atendimento automático encerrado.'}</p>}
        <form className="mt-4 space-y-2" onSubmit={event => { event.preventDefault(); void send(); }}>
          <textarea aria-label="Mensagem do cliente simulado" placeholder="Escreva a mensagem do cliente…" rows={3} maxLength={4000}
            className="border-input bg-background w-full rounded-md border p-3 text-sm" value={draft}
            disabled={busy || result?.state.stopped} onChange={event => setDraft(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !draft.trim() || result?.state.stopped}>Simular resposta</Button>
            <Button type="button" variant="outline" disabled={busy || !messages.length || result?.state.stopped} onClick={() => void send('document')}>Simular envio de comprovante</Button>
          </div>
        </form>
      </div>
      <aside className="min-w-0 space-y-4 rounded-xl border bg-card p-4" aria-label="Card virtual da simulação">
        <h3 className="font-semibold">Card virtual · não salvo no CRM</h3>
        <p className="text-sm"><strong>Nome:</strong> {result?.deal?.title || 'Nome a confirmar'}</p>
        <p className="text-sm"><strong>Valor previsto:</strong> {(result?.deal?.value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} · não confirma pagamento</p>
        <p className="text-sm"><strong>Etapa prevista:</strong> {SIMULATOR_STAGES[result?.state.stage ?? 'new_lead']}</p>
        <p className="whitespace-pre-wrap break-words text-sm"><strong>Resumo:</strong> {result?.summary || 'As informações aparecerão conforme a conversa evoluir.'}</p>
        <p className="text-sm"><strong>Próxima ação:</strong> {result?.state.memory.nextAction || 'Acolher e conhecer o cliente.'}</p>
        <p className="text-sm"><strong>Retomadas:</strong> {result?.followupsEligible ? 'Elegível em princípio; no atendimento real também dependem da configuração, horário e ausência de resposta ou intervenção humana.' : 'Nenhuma retomada indicada neste momento.'}</p>
        {result && <p className="text-muted-foreground border-t pt-3 text-xs">Configuração usada: {result.configuration.provider} · {result.configuration.model}. Ativação do atendimento: {result.configuration.liveEnabled ? 'ligada' : 'desligada'}. Este teste não altera essa ativação.</p>}
      </aside>
    </div>
  </section>;
}
