'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Coins,
  Loader2,
  MessageCircleQuestion,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';

interface ManagedSnapshot {
  policy: {
    managed_ai_enabled: boolean;
    spend_alert_percent: number;
    allow_fill_empty_fields: boolean;
    allow_create_tasks: boolean;
    allow_update_score: boolean;
    allow_assign_responsible: boolean;
  };
  credits: {
    included: number;
    purchased: number;
    reserved: number;
    consumed: number;
    remaining: number;
    periodStart: string;
    periodEnd: string | null;
  };
  providerReady: boolean;
}

interface DailySummary {
  id: string;
  summary_date: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  summary: string | null;
  error_code: string | null;
}

interface CrmQuestion {
  id: string;
  question: string;
  answer: string | null;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  error_code: string | null;
}

const AUTONOMY = [
  [
    'allow_fill_empty_fields',
    'Preencher campos vazios',
    'Somente dados explicitamente informados pelo cliente.',
  ],
  [
    'allow_create_tasks',
    'Criar tarefas',
    'Transforma a próxima ação sugerida em tarefa comercial.',
  ],
  [
    'allow_update_score',
    'Atualizar score',
    'Atualiza a pontuação comercial com registro de auditoria.',
  ],
  [
    'allow_assign_responsible',
    'Atribuir responsável',
    'Usa a distribuição configurada pela empresa.',
  ],
] as const;

export function ManagedAiSettings() {
  const { canEditSettings } = useAuth();
  const [snapshot, setSnapshot] = useState<ManagedSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [summaries, setSummaries] = useState<DailySummary[]>([]);
  const [questions, setQuestions] = useState<CrmQuestion[]>([]);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/ai/managed', { cache: 'no-store' });
      const json = await response.json();
      if (!response.ok)
        throw new Error(json.error ?? 'Falha ao carregar IA gerenciada');
      setSnapshot(json);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Falha ao carregar IA gerenciada'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadIntelligence = useCallback(async () => {
    const [summaryResponse, questionResponse] = await Promise.all([
      fetch('/api/ai/manager-summary', { cache: 'no-store' }),
      fetch('/api/ai/questions', { cache: 'no-store' }),
    ]);
    if (summaryResponse.ok) {
      const json = await summaryResponse.json();
      setSummaries(json.summaries ?? []);
    }
    if (questionResponse.ok) {
      const json = await questionResponse.json();
      setQuestions(json.questions ?? []);
    }
  }, []);

  useEffect(() => {
    void loadIntelligence();
  }, [loadIntelligence]);

  const requestDailySummary = async () => {
    const response = await fetch('/api/ai/manager-summary', { method: 'POST' });
    const json = await response.json();
    if (!response.ok) {
      toast.error(json.error ?? 'Não foi possível solicitar o resumo diário');
      return;
    }
    toast.success(
      json.queued
        ? 'Resumo diário colocado na fila.'
        : 'Resumo de hoje já solicitado.'
    );
    await loadIntelligence();
  };

  const askCrm = async () => {
    const value = question.trim();
    if (!value) return;
    setAsking(true);
    try {
      const response = await fetch('/api/ai/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: value }),
      });
      const json = await response.json();
      if (!response.ok)
        throw new Error(json.error ?? 'Não foi possível enviar a pergunta');
      setQuestion('');
      toast.success('Pergunta colocada na fila de análise.');
      await loadIntelligence();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível enviar a pergunta'
      );
    } finally {
      setAsking(false);
    }
  };

  const updatePolicy = <K extends keyof ManagedSnapshot['policy']>(
    key: K,
    value: ManagedSnapshot['policy'][K]
  ) => {
    setSnapshot((current) =>
      current
        ? { ...current, policy: { ...current.policy, [key]: value } }
        : current
    );
  };

  const save = async () => {
    if (!snapshot) return;
    setSaving(true);
    try {
      const response = await fetch('/api/ai/managed', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot.policy),
      });
      const json = await response.json();
      if (!response.ok)
        throw new Error(json.error ?? 'Não foi possível salvar');
      setSnapshot(json);
      toast.success('Política de IA atualizada.');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível salvar'
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading || !snapshot) {
    return (
      <div className="text-muted-foreground flex items-center justify-center py-16 text-sm">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Carregando IA
        gerenciada...
      </div>
    );
  }

  const total = snapshot.credits.included + snapshot.credits.purchased;
  const disabled = !canEditSettings || saving;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Coins className="text-primary h-4 w-4" /> Créditos do mês
          </CardTitle>
          <CardDescription>
            O DOMINA reserva o custo máximo antes de cada chamada. Uma
            solicitação sem saldo não chega à OpenAI.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              ['Disponível', snapshot.credits.remaining],
              ['Consumido', snapshot.credits.consumed],
              ['Reservado', snapshot.credits.reserved],
              ['Total', total],
            ].map(([label, value]) => (
              <div key={label} className="bg-muted rounded-lg p-3">
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="text-foreground mt-1 text-xl font-semibold">
                  {value}
                </p>
              </div>
            ))}
          </div>
          <p className="text-muted-foreground mt-3 text-xs">
            Incluídos: {snapshot.credits.included} · Extras:{' '}
            {snapshot.credits.purchased} · Alerta em{' '}
            {snapshot.policy.spend_alert_percent}%
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <MessageCircleQuestion className="text-primary h-4 w-4" />{' '}
            Inteligência do CRM
          </CardTitle>
          <CardDescription>
            Resumo diário e perguntas usam um retrato controlado dos dados. A IA
            não recebe acesso ao banco nem executa consultas.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-foreground text-sm font-medium">
                Resumo do gestor
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void loadIntelligence()}
                >
                  <RefreshCw className="mr-2 h-3.5 w-3.5" /> Atualizar
                </Button>
                <Button
                  size="sm"
                  onClick={() => void requestDailySummary()}
                  disabled={
                    !snapshot.policy.managed_ai_enabled || !canEditSettings
                  }
                >
                  Gerar hoje
                </Button>
              </div>
            </div>
            {summaries[0] ? (
              <div className="bg-muted/50 rounded-lg border p-3 text-sm">
                <p className="text-muted-foreground mb-2 text-xs">
                  {summaries[0].summary_date} · {summaries[0].status}
                </p>
                <p className="whitespace-pre-wrap">
                  {summaries[0].summary ??
                    (summaries[0].status === 'failed'
                      ? (summaries[0].error_code ?? 'Falha ao gerar resumo.')
                      : 'Processamento em fila.')}
                </p>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                Nenhum resumo gerado.
              </p>
            )}
          </div>

          <div className="border-border space-y-3 border-t pt-4">
            <p className="text-foreground text-sm font-medium">
              Pergunte sobre o CRM
            </p>
            <div className="flex gap-2">
              <input
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="Ex.: Quais são as prioridades comerciais de hoje?"
                maxLength={2000}
                className="border-input bg-background min-w-0 flex-1 rounded-md border px-3 py-2 text-sm"
                disabled={!snapshot.policy.managed_ai_enabled || asking}
              />
              <Button
                onClick={() => void askCrm()}
                disabled={
                  !snapshot.policy.managed_ai_enabled ||
                  asking ||
                  !question.trim()
                }
              >
                {asking && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Perguntar
              </Button>
            </div>
            {questions.slice(0, 3).map((item) => (
              <div key={item.id} className="rounded-lg border p-3 text-sm">
                <p className="font-medium">{item.question}</p>
                <p className="text-muted-foreground mt-2 whitespace-pre-wrap">
                  {item.answer ??
                    (item.status === 'failed'
                      ? (item.error_code ?? 'Falha ao responder.')
                      : 'Processamento em fila.')}
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bot className="text-primary h-4 w-4" /> IA gerenciada pela DOMINA
          </CardTitle>
          <CardDescription>
            A chave fica somente no servidor. O agente BYOK atual continua
            disponível durante a transição.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!snapshot.providerReady && (
            <div className="border-border bg-muted/50 text-muted-foreground rounded-lg border px-3 py-2 text-xs">
              Ambiente ainda sem chave gerenciada validada. A ativação geral
              permanece bloqueada.
            </div>
          )}
          <PolicySwitch
            title="Ativar IA gerenciada"
            description="Chave geral para resumos, análises e ações autorizadas."
            checked={snapshot.policy.managed_ai_enabled}
            onChange={(value) => updatePolicy('managed_ai_enabled', value)}
            disabled={disabled || !snapshot.providerReady}
          />

          <div className="border-border border-t pt-4">
            <div className="mb-3 flex items-center gap-2">
              <ShieldCheck className="text-primary h-4 w-4" />
              <div>
                <p className="text-foreground text-sm font-medium">
                  Autonomia permitida
                </p>
                <p className="text-muted-foreground text-xs">
                  Tudo começa desligado e cada ação gera auditoria.
                </p>
              </div>
            </div>
            <div className="space-y-3">
              {AUTONOMY.map(([key, title, description]) => (
                <PolicySwitch
                  key={key}
                  title={title}
                  description={description}
                  checked={snapshot.policy[key]}
                  onChange={(value) => updatePolicy(key, value)}
                  disabled={disabled}
                />
              ))}
            </div>
          </div>

          <div className="flex justify-end">
            <Button onClick={() => void save()} disabled={disabled}>
              {saving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              Salvar política
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function PolicySwitch({
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}) {
  return (
    <div className="border-border flex items-center justify-between gap-4 rounded-lg border p-3">
      <div>
        <p className="text-foreground text-sm font-medium">{title}</p>
        <p className="text-muted-foreground text-xs">{description}</p>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}
