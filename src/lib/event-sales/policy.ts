export type SalesStage =
  | 'base'
  | 'new_lead'
  | 'conversation'
  | 'interested'
  | 'link_sent'
  | 'payment_pending'
  | 'purchased'
  | 'disqualified';

export type SalesIntent =
  | 'opt_out'
  | 'not_interested'
  | 'question'
  | 'interested'
  | 'payment_choice'
  | 'payment_proof'
  | 'human_help'
  | 'other'
  | 'greeting'
  | 'objection'
  | 'payment_later';

export interface SalesDecision {
  intent: SalesIntent;
  stage: SalesStage | null;
  handoff: boolean;
  suppressOutreach: boolean;
}

/** The model may suggest a stage, but cannot confirm a purchase. */
export function decideSalesTransition(
  intent: SalesIntent,
  current: SalesStage,
): SalesDecision {
  if (intent === 'opt_out' || intent === 'not_interested') {
    return {
      intent,
      stage: 'disqualified',
      handoff: false,
      suppressOutreach: true,
    };
  }
  if (intent === 'human_help' || intent === 'payment_proof' || intent === 'other') {
    return {
      intent,
      stage: intent === 'payment_proof' ? 'payment_pending' : null,
      handoff: true,
      suppressOutreach: true,
    };
  }
  const suggested: Partial<Record<SalesIntent, SalesStage>> = {
    question: 'conversation',
    greeting: 'conversation',
    objection: 'interested',
    interested: 'interested',
    payment_later: 'interested',
    payment_choice: 'link_sent',
  };
  const stage = suggested[intent] ?? null;
  const order: SalesStage[] = [
    'base', 'new_lead', 'conversation', 'interested', 'link_sent',
    'payment_pending', 'purchased',
  ];
  if (current === 'purchased' || current === 'disqualified') {
    return { intent, stage: null, handoff: false, suppressOutreach: true };
  }
  return {
    intent,
    stage: stage && order.indexOf(stage) > order.indexOf(current) ? stage : null,
    handoff: false,
    suppressOutreach: false,
  };
}

export function normalizeFirstName(name: string | null): string | null {
  const first = name?.trim().split(/\s+/)[0] ?? '';
  if (!first || /^\+?\d[\d.\s()-]*$/.test(first)) return null;
  return first.slice(0, 40);
}

export function warmIntroduction(name: string | null): string {
  const first = normalizeFirstName(name);
  const greeting = first ? `Oi, ${first}!` : 'Oi!';
  return `${greeting} Aqui é da equipe da Suzy Seroa, da Fábrica de Mentores. O Sergipe Summit 2027 será em 23 de janeiro, em Aracaju. Posso te enviar os detalhes dos ingressos por aqui? Se preferir não receber novidades, é só me avisar.`;
}

/** Render one approved message without trying to disguise bulk delivery. */
export function renderCampaignMessage(template: string, name: string | null): string {
  const first = normalizeFirstName(name) || 'tudo bem';
  const body = template.replaceAll('{primeiro_nome}', first).trim();
  const optOut = 'Se preferir não receber novidades, é só me avisar.';
  return body.includes(optOut) ? body : `${body}\n\n${optOut}`;
}

/** Short factual CRM note; never replaces notes written by the team. */
export function eventSalesSummary(args: {
  inboundText: string | null;
  intent: SalesIntent;
  quantity: number | null;
  paymentMethod: 'pix' | 'card' | null;
  handoff: boolean;
}): string {
  const labels: Record<SalesIntent, string> = {
    opt_out: 'Pediu para não receber mensagens',
    not_interested: 'Não tem interesse',
    question: 'Tirando dúvidas sobre o evento',
    interested: 'Demonstrou interesse',
    payment_choice: args.paymentMethod ? 'Escolheu forma de pagamento' : 'Quer avançar na compra',
    payment_proof: 'Enviou mídia ou comprovante para verificação humana',
    human_help: 'Pediu atendimento humano',
    other: 'Assunto fora do escopo; encaminhar à equipe',
    greeting: 'Acolhimento e qualificação',
    objection: 'Tratando objeção',
    payment_later: 'Compra prevista para outro momento',
  };
  const parts = [labels[args.intent]];
  if (args.quantity) parts.push(`${args.quantity} ingresso(s)`);
  if (args.paymentMethod) parts.push(args.paymentMethod === 'pix' ? 'Pix' : 'cartão');
  if (args.handoff) parts.push('ação humana necessária');
  const excerpt = args.inboundText?.replace(/\s+/g, ' ').trim().slice(0, 150);
  if (excerpt) parts.push(`Última mensagem: “${excerpt}”`);
  return parts.join(' · ').slice(0, 400);
}

/** These delays are advice for an existing customer-initiated conversation only. */
export const FOLLOW_UP_DELAYS_MS = [2 * 60 * 60_000, 20 * 60 * 60_000] as const;

export function maySendSessionFollowUp(args: {
  now: Date;
  lastInboundAt: Date | null;
  optedOut: boolean;
  purchased: boolean;
  humanAssigned: boolean;
  followUpsSent: number;
}): boolean {
  if (
    args.optedOut || args.purchased || args.humanAssigned ||
    args.followUpsSent >= FOLLOW_UP_DELAYS_MS.length || !args.lastInboundAt
  ) return false;
  const age = args.now.getTime() - args.lastInboundAt.getTime();
  return age >= FOLLOW_UP_DELAYS_MS[args.followUpsSent] && age < 24 * 60 * 60_000;
}
