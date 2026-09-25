'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Loader2, RefreshCw, Sparkles } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { useAuth } from '@/hooks/use-auth'

interface InsightPayload {
  summary: string
  sentiment: 'positive' | 'neutral' | 'negative' | 'mixed'
  risk_level: 'low' | 'medium' | 'high'
  qualification_score: number
  extracted_fields: Record<string, string>
  suggested_next_task: string | null
  suggested_stage: string | null
  source_last_message_at: string | null
  model: string
  updated_at: string
}

const SENTIMENT_LABEL: Record<InsightPayload['sentiment'], string> = {
  positive: 'Positivo',
  neutral: 'Neutro',
  negative: 'Negativo',
  mixed: 'Misto',
}

const RISK_LABEL: Record<InsightPayload['risk_level'], string> = {
  low: 'Risco baixo',
  medium: 'Risco médio',
  high: 'Risco alto',
}

export function AiConversationInsight({
  conversationId,
}: {
  conversationId: string | null
}) {
  const { hasAdvancedFeature, canSendMessages } = useAuth()
  const enabled = hasAdvancedFeature('crm_ai')
  const [insight, setInsight] = useState<InsightPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [queuing, setQueuing] = useState(false)
  const activeConversationRef = useRef<string | null>(conversationId)

  const load = useCallback(async (id: string, quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const response = await fetch(`/api/ai/conversations/${id}/summary`, {
        cache: 'no-store',
      })
      const json = await response.json()
      if (!response.ok) throw new Error(json.error ?? 'Falha ao carregar análise')
      if (activeConversationRef.current === id) setInsight(json.insight ?? null)
      return json.insight as InsightPayload | null
    } catch (error) {
      if (!quiet) {
        toast.error(
          error instanceof Error ? error.message : 'Falha ao carregar análise',
        )
      }
      return null
    } finally {
      if (!quiet && activeConversationRef.current === id) setLoading(false)
    }
  }, [])

  useEffect(() => {
    activeConversationRef.current = conversationId
    setInsight(null)
    if (!enabled || !conversationId) return
    void load(conversationId)
  }, [conversationId, enabled, load])

  const generate = useCallback(async () => {
    if (!conversationId || queuing) return
    setQueuing(true)
    try {
      const response = await fetch(
        `/api/ai/conversations/${conversationId}/summary`,
        { method: 'POST' },
      )
      const json = await response.json()
      if (!response.ok) throw new Error(json.error ?? 'Não foi possível iniciar a análise')
      toast.success(json.queued ? 'Análise adicionada à fila.' : 'Análise já está na fila.')

      const previousUpdatedAt = insight?.updated_at ?? null
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1_500))
        if (activeConversationRef.current !== conversationId) break
        const refreshed = await load(conversationId, true)
        if (refreshed && refreshed.updated_at !== previousUpdatedAt) break
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível iniciar a análise',
      )
    } finally {
      if (activeConversationRef.current === conversationId) setQueuing(false)
    }
  }, [conversationId, insight?.updated_at, load, queuing])

  if (!enabled || !conversationId) return null

  return (
    <>
      <section aria-label="Análise da conversa com IA">
        <div className="flex items-center justify-between gap-2">
          <div className="text-muted-foreground flex items-center gap-2 px-1 text-xs font-medium tracking-wider uppercase">
            <Sparkles className="h-3 w-3" />
            Análise da conversa
          </div>
          {canSendMessages && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-primary hover:bg-primary/10 h-7 px-2 text-xs"
              disabled={queuing || loading}
              onClick={() => void generate()}
            >
              {queuing ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 h-3 w-3" />
              )}
              {insight ? 'Atualizar' : 'Analisar'}
            </Button>
          )}
        </div>

        {loading ? (
          <div className="text-muted-foreground mt-3 flex items-center gap-2 px-1 text-xs">
            <Loader2 className="h-3 w-3 animate-spin" /> Carregando análise...
          </div>
        ) : insight ? (
          <div className="bg-muted nova:border nova:border-border/60 nova:bg-background/45 mt-2 space-y-3 rounded-lg px-3 py-3">
            <p className="text-foreground text-xs leading-relaxed">{insight.summary}</p>
            <div className="flex flex-wrap gap-1.5 text-[10px]">
              <span className="bg-background text-muted-foreground rounded-full px-2 py-1">
                {SENTIMENT_LABEL[insight.sentiment]}
              </span>
              <span className="bg-background text-muted-foreground rounded-full px-2 py-1">
                {RISK_LABEL[insight.risk_level]}
              </span>
              <span className="bg-primary/10 text-primary rounded-full px-2 py-1 font-medium">
                Score {insight.qualification_score}
              </span>
            </div>
            {Object.keys(insight.extracted_fields).length > 0 && (
              <dl className="space-y-1 text-[11px]">
                {Object.entries(insight.extracted_fields).map(([key, value]) => (
                  <div key={key} className="grid grid-cols-[auto_1fr] gap-2">
                    <dt className="text-muted-foreground capitalize">{key}</dt>
                    <dd className="text-foreground text-right">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {(insight.suggested_next_task || insight.suggested_stage) && (
              <div className="border-border space-y-1 border-t pt-2 text-[11px]">
                {insight.suggested_next_task && (
                  <p>
                    <span className="text-muted-foreground">Próxima ação: </span>
                    <span className="text-foreground">{insight.suggested_next_task}</span>
                  </p>
                )}
                {insight.suggested_stage && (
                  <p>
                    <span className="text-muted-foreground">Etapa sugerida: </span>
                    <span className="text-foreground">{insight.suggested_stage}</span>
                  </p>
                )}
              </div>
            )}
            <p className="text-muted-foreground flex items-start gap-1 text-[10px]">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              Sugestões da IA. Nenhuma ação foi aplicada automaticamente.
            </p>
          </div>
        ) : (
          <p className="text-muted-foreground mt-2 px-1 text-xs">
            Gere um resumo com sinais comerciais desta conversa.
          </p>
        )}
      </section>
      <div className="border-border my-4 border-t" />
    </>
  )
}
