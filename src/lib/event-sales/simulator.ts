import type { AiConfig, ChatMessage } from '@/lib/ai/types';
import { aiContextMessageLimit } from '@/lib/ai/defaults';
import type { EventSalesFacts } from './agent';
import { parseSalesMemory } from './memory';
import type { SalesStage } from './policy';
import { planEventSalesTurn, resolveEventSalesDecision } from './turn';
import { previousAssistantTurn } from './dialogue';
import { eventSalesDealFields } from './deal-fields';
import { paidQualificationEnabled } from './paid-qualification';

import { SIMULATOR_STAGES, type SimulatorState } from './simulator-types';
export type SimulatorInput = { messages: ChatMessage[]; state: SimulatorState; contentType: string; newPaidLead?: boolean };

export function parseSimulatorInput(body: unknown): SimulatorInput | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.messages) || raw.messages.length < 1 || raw.messages.length > 100) return null;
  const messages: ChatMessage[] = [];
  let size = 0;
  for (const item of raw.messages) {
    if (!item || typeof item !== 'object' || !['user', 'assistant'].includes(item.role) ||
        typeof item.content !== 'string' || !item.content.trim() || item.content.length > 4000) return null;
    size += item.content.length;
    if (size > 60_000) return null;
    messages.push({ role: item.role, content: item.content.trim() });
  }
  if (messages.at(-1)?.role !== 'user') return null;
  const value = raw.state && typeof raw.state === 'object' ? raw.state as Record<string, unknown> : {};
  const stage = value.stage ?? 'new_lead';
  if (typeof stage !== 'string' || !Object.hasOwn(SIMULATOR_STAGES, stage)) return null;
  const contentType = raw.contentType ?? 'text';
  if (!['text', 'image', 'document', 'audio'].includes(String(contentType))) return null;
  return {
    messages: messages.slice(-Math.min(100, Math.max(60, aiContextMessageLimit()))),
    state: { memory: parseSalesMemory(value.memory), stage: stage as SalesStage, stopped: value.stopped === true },
    contentType: String(contentType),
    newPaidLead: raw.newPaidLead === true,
  };
}

/** Real reply policy with a virtual card. Absolutely no writes or sends. */
export async function simulateEventSalesTurn(input: SimulatorInput, config: AiConfig, facts: EventSalesFacts) {
  if (input.state.stopped || ['purchased', 'disqualified'].includes(input.state.stage)) {
    return { state: input.state, bubbles: [], handoff: false, followupsEligible: false,
      summary: '', intent: null, notice: 'O atendimento automático já terminou. Inicie uma nova simulação.' };
  }
  const enroll = input.newPaidLead && paidQualificationEnabled() && input.state.stage === 'new_lead' &&
    !input.state.memory.introduced && !input.messages.some(m => m.role === 'assistant');
  const memory = enroll ? { ...input.state.memory, paidQualificationVersion: 1 as const,
    paidQualificationStartedAt: new Date().toISOString() } : input.state.memory;
  const state = { ...input.state, memory, firstReply: !memory.introduced &&
    !input.messages.some(m => m.role === 'assistant' && /\b(?:Lexa|Fabi)\b/i.test(m.content)) };
  const text = input.messages.at(-1)!.content;
  const decision = await resolveEventSalesDecision({ ...input, config, facts, state, text });
  const plan = planEventSalesTurn({ decision, facts, inboundText: text,
    previousAssistant: previousAssistantTurn(input.messages),
    state: { ...state, paidOriginForStage: input.newPaidLead || memory.paidQualificationVersion === 1 } });
  return {
    state: {
      memory: { ...plan.memory, ...(plan.bubbles.length ? { introduced: true } : {}) },
      stage: plan.manualPayment ? 'interested' as const : plan.targetStage ?? state.stage,
      stopped: plan.outgoing.handoff || plan.transition.suppressOutreach,
    },
    bubbles: plan.bubbles, creative: plan.sendCreative ? '/events/sergipe-summit-2027.jpeg' : null,
    summary: plan.summary, intent: plan.intent,
    handoff: plan.outgoing.handoff, followupsEligible: plan.scheduleFollowups,
    deal: eventSalesDealFields(plan.memory, facts),
    notice: decision.ignoreAutomaticInput ? 'Aviso automático de atendimento: aguardar uma resposta pessoal, sem enviar mensagem.'
      : plan.intent === 'opt_out' ? 'Pedido de parada: no atendimento real, interrompe os envios sem nova mensagem.' : null,
  };
}
