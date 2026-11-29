import type { SalesMemory } from './memory';

export interface PurchaseCommitment {
  status: 'offered' | 'needs_date' | 'scheduled' | 'declined' | 'completed';
  dueAt?: string;
  key: string;
  request: string;
  consent: boolean;
  purpose?: 'send_card_checkout';
}
const clean = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export type ReminderAction = 'none' | 'request' | 'accept' | 'reschedule' | 'decline' | 'defer_purchase' | 'resume_now';
const months = ['janeiro','fevereiro','marco','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
const zone = 'America/Fortaleza'; // Aracaju uses the same UTC-3 offset.

export function parseCommitment(raw: unknown): PurchaseCommitment | undefined {
  if (!raw || typeof raw !== 'object') return;
  const v = raw as Record<string, unknown>;
  if (!['offered','needs_date','scheduled','declined','completed'].includes(String(v.status)) ||
      typeof v.key !== 'string' || !v.key || typeof v.request !== 'string') return;
  const dueAt = typeof v.dueAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v.dueAt) && Number.isFinite(Date.parse(v.dueAt)) ? v.dueAt : undefined;
  if (v.status === 'scheduled' && (!dueAt || v.consent !== true)) return;
  return { status: v.status as PurchaseCommitment['status'], key: v.key.slice(0,100), request: v.request.slice(0,180), consent: v.consent === true, ...(dueAt ? { dueAt } : {}), ...(v.purpose === 'send_card_checkout' ? { purpose: v.purpose } : {}) };
}

export function commitmentLabel(iso: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** Calendar arithmetic anchored to the inbound timestamp, never server UTC midnight. */
export function resolvePurchaseDate(text: string, now: Date): string | null {
  const t = clean(text);
  const local = new Date(now.getTime() - 3 * 3600_000);
  let y = local.getUTCFullYear(), m = local.getUTCMonth(), d = local.getUTCDate();
  let found = false;
  // An explicit appointment date wins over context such as "hoje não posso".
  const explicitCalendar = /\bdia\s+\d{1,2}\b|\b\d{1,2}\/\d{1,2}\b/.test(t) ||
    new RegExp(`\\b\\d{1,2} de (${months.join('|')})\\b`).test(t);
  if (!explicitCalendar && /\bdepois de amanha\b/.test(t)) { d += 2; found = true; }
  else if (!explicitCalendar && /\bamanha\b/.test(t)) { d++; found = true; }
  else if (!explicitCalendar && /\bhoje\b/.test(t)) found = true;
  else {
    const days = t.match(/\bdaqui a (\d{1,3}) dias?\b/);
    const date = t.match(/\b(?:dia\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/);
    const written = t.match(new RegExp(`\\b(?:dia\\s+)?(\\d{1,2}) de (${months.join('|')})(?: de (\\d{4}))?\\b`));
    const day = t.match(/\bdia (\d{1,2})(?![\d/])\b/);
    if (days) { d += Number(days[1]); found = true; }
    else if (date || written) {
      const match = (date || written)!;
      d = Number(match[1]); m = date ? Number(match[2]) - 1 : months.indexOf(match[2]);
      y = match[3] ? Number(match[3]) : y;
      // A missing year in a past date is ambiguous; ask rather than silently choosing next year.
      if (m < 0 || m > 11 || d < 1 || new Date(Date.UTC(y,m+1,0)).getUTCDate() < d) return null;
      found = true;
    } else if (day && !/semana|mes/.test(t)) {
      d = Number(day[1]);
      if (d < local.getUTCDate() || d < 1 || d > new Date(Date.UTC(y,m+1,0)).getUTCDate()) return null;
      found = true;
    } else {
      const weekdays = ['domingo','segunda','terca','quarta','quinta','sexta','sabado'];
      const index = weekdays.findIndex(value => new RegExp(`\\b${value}(?:-feira)?\\b`).test(t));
      if (index >= 0) {
        d += (index - local.getUTCDay() + 7) % 7 || 7;
        found = true;
      }
    }
  }
  if (!found) return null;
  const time = t.match(/\b(?:as|pelas)\s*(\d{1,2})(?::(\d{2})|h(\d{2})?)?\b/);
  const hour = time ? Number(time[1]) : /a tarde|de tarde/.test(t) ? 14 : 10;
  const minute = Number(time?.[2] || time?.[3] || 0);
  // Ask for a business-hours time rather than moving the customer's appointment silently.
  if (hour < 9 || hour >= 20 || minute > 59) return null;
  const date = new Date(Date.UTC(y,m,d,hour+3,minute));
  if (date.getTime() <= now.getTime() || date.getTime() > now.getTime()+366*86400_000) return null;
  return date.toISOString();
}

export function isReminderDecline(text: string): boolean {
  return /^(?:nao(?: precisa| quero)?(?:,? obrigado)?|(?:pode )?(?:cancelar|cancele|dispenso) (?:o )?lembrete|nao (?:precisa|quero) (?:de )?lembrete)[.!\s]*$/.test(clean(text));
}

export function planPurchaseCommitment(args: { text: string; memory: SalesMemory; now: Date; force?: boolean; semanticAction?: ReminderAction; knowledgeText: string }) {
  const { text, memory, now } = args;
  const t = clean(text), old = memory.commitment;
  const awaiting = old && ['offered','needs_date'].includes(old.status);
  const action = args.semanticAction;
  const semanticConsent = ['request','accept','reschedule'].includes(action ?? '');
  if (action === 'resume_now' && old) return { commitment: { ...old, status: 'completed' as const }, reply: '' };
  const explicitlyRemind = /\b(?:me (?:lembre|lembra|avise|avisa|chame)|(?:pode|quero) (?:me )?(?:lembrar|lembrete)|mande (?:um )?lembrete)\b/.test(t);
  const dateWords = /\b(?:amanha|hoje|semana|mes|dia \d|daqui a|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b|\d{1,2}\/\d{1,2}/.test(t);
  const futurePurchase = /\b(?:vou|irei|posso|pretendo|quero|consigo|deixo para|so posso)\b.{0,30}\b(?:pagar|comprar|fechar|fazer o pix|ingressos?)\b|\b(?:pago|compro|fecho)\b/.test(t);
  // Mixed requests go through the classifier so an unrelated request cannot bypass scope guards.
  const reminderTask = t.replace(/\b(?:me (?:lembre|lembra|avise|avisa|chame)|(?:pode|quero) (?:me )?(?:lembrar|lembrete)|mande (?:um )?lembrete)\b/, '')
    .replace(/\b(?:amanha|hoje|depois|de|daqui|a|as|pelas|dia|dias|semana|que|vem|mes|segunda|terca|quarta|quinta|sexta|sabado|domingo|feira|pela|manha|tarde|no|na|do|dos|pagamento|pix|ingresso|ingressos|por|favor)\b/g, '').replace(/[\d\s:/.?!,h-]/g, '');
  const simple = t.length <= 180 && (!explicitlyRemind || reminderTask === '') &&
    (!t.includes('?') || explicitlyRemind) && !/\b(?:emprestimo|boleto|aluguel|conta de|outro evento|programacao|consultoria|desconto|cupom|reclamacao|atendente|humano|equipe)\b/.test(t);
  const confirmation = awaiting && /^(?:sim|pode(?: sim)?|claro|combinado|ok|pode me lembrar)[.!\s]*$/.test(t);
  const decline = (awaiting || old?.status === 'scheduled') && (action === 'decline' || isReminderDecline(text));
  if (!decline && !confirmation && !semanticConsent && action !== 'defer_purchase' && !(simple && (explicitlyRemind || (futurePurchase && dateWords) || (awaiting && dateWords))) && !(args.force && (explicitlyRemind || futurePurchase && dateWords))) return null;
  const name = memory.name?.split(/\s+/)[0];
  const greet = `Perfeito${name ? `, ${name}` : ''}!`;
  if (decline) return { commitment: { ...old!, status: 'declined' as const, consent: false }, reply: 'Tudo bem, não vou programar um lembrete. Continuo à disposição se precisar de ajuda com os ingressos.' };
  let dueAt = confirmation ? old?.dueAt || null : resolvePurchaseDate(text, now);
  if (!dueAt && semanticConsent && old?.dueAt) {
    const d = new Date(Date.parse(old.dueAt) - 3 * 3600_000);
    dueAt = resolvePurchaseDate(`${d.getUTCDate()}/${d.getUTCMonth()+1}/${d.getUTCFullYear()} ${text}`, now);
  }
  if (dueAt && Date.parse(dueAt) <= now.getTime()) dueAt = null;
  const eventDate = clean(args.knowledgeText).match(/\b(\d{1,2}) de (janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?: de)? (20\d{2})\b/);
  if (dueAt && eventDate && Date.parse(dueAt) >= Date.UTC(Number(eventDate[3]),months.indexOf(eventDate[2]),Number(eventDate[1]),3)) dueAt = null;
  const consent = semanticConsent || explicitlyRemind || Boolean(confirmation) || Boolean(awaiting && old.consent);
  const key = confirmation ? old!.key : `${now.toISOString()}:${dueAt || 'date'}`;
  const purpose = old?.purpose ?? (semanticConsent && memory.paymentMethod === 'card' ? 'send_card_checkout' as const : undefined);
  const commitment: PurchaseCommitment = { status: dueAt ? consent ? 'scheduled' : 'offered' : 'needs_date', key, request: text.slice(0,180), consent, ...(dueAt ? { dueAt } : {}), ...(purpose ? {purpose} : {}) };
  if (!dueAt) return { commitment, reply: `${greet} Posso te ajudar a acompanhar essa compra. Para qual dia e horário, entre 9h e 20h de Aracaju e antes do evento, você prefere combinar um lembrete?` };
  const label = commitmentLabel(dueAt);
  return { commitment, reply: consent
    ? `${greet} Combinado: vou te chamar em ${label}, no horário de Aracaju, para saber se posso ajudar com a compra. Continuo à disposição!`
    : `${greet} Tudo bem. Continuo à disposição para te ajudar com os ingressos.\n\nPosso te mandar um lembrete em ${label}, no horário de Aracaju?` };
}
