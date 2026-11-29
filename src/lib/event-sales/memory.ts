import { parseCommitment, commitmentLabel, type PurchaseCommitment } from './commitment';
/** Customer-provided or account-scoped contact facts. Stored separately from human notes. */
export interface SalesMemory {
  name?: string;
  profile?: string;
  niche?: string;
  companyName?: string;
  companyNotApplicable?: boolean;
  goal?: string;
  objection?: string;
  objectionStatus?: 'active' | 'historical';
  nextAction?: string;
  quantity?: number;
  quantityConfirmed?: boolean;
  paymentMethod?: 'pix' | 'card';
  introduced?: boolean;
  eventOverviewShared?: boolean;
  pricesShared?: boolean;
  commitment?: PurchaseCommitment;
  paidQualificationVersion?: 1;
  paidQualificationStartedAt?: string;
}

export function parseSalesMemory(value: unknown): SalesMemory {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const result: SalesMemory = {};
  for (const key of ['name', 'profile', 'niche', 'companyName', 'goal', 'objection', 'nextAction'] as const) {
    if (typeof raw[key] === 'string' && raw[key].trim() &&
      !/^(não informado|não informada|desconhecido|desconhecida|unknown|null|n\/a)$/i.test(raw[key].trim())) {
      result[key] = raw[key].replace(/\s+/g, ' ').trim().slice(0,
        key === 'name' || key === 'companyName' ? 80 : 180);
    }
  }
  if (Number.isInteger(raw.quantity) && Number(raw.quantity) >= 1 && Number(raw.quantity) <= 100) {
    result.quantity = Number(raw.quantity);
  }
  if (raw.paymentMethod === 'pix' || raw.paymentMethod === 'card') result.paymentMethod = raw.paymentMethod;
  if (typeof raw.quantityConfirmed === 'boolean') result.quantityConfirmed = raw.quantityConfirmed;
  if (raw.objectionStatus === 'active' || raw.objectionStatus === 'historical') result.objectionStatus = raw.objectionStatus;
  if (raw.introduced === true) result.introduced = true;
  if (raw.eventOverviewShared === true) result.eventOverviewShared = true;
  if (raw.pricesShared === true) result.pricesShared = true;
  if (typeof raw.companyNotApplicable === 'boolean') result.companyNotApplicable = raw.companyNotApplicable;
  if (raw.paidQualificationVersion === 1 && typeof raw.paidQualificationStartedAt === 'string' &&
      Number.isFinite(Date.parse(raw.paidQualificationStartedAt))) {
    result.paidQualificationVersion = 1;
    result.paidQualificationStartedAt = new Date(raw.paidQualificationStartedAt).toISOString();
  }
  const commitment = parseCommitment(raw.commitment);
  if (commitment) result.commitment = commitment;
  return result;
}

/** Use a known CRM contact name for qualification, without replacing a preferred name stated in chat. */
export function memoryWithKnownContactName(memory: SalesMemory, contactName: string | null | undefined): SalesMemory {
  if (memory.name || !contactName) return memory;
  const name = contactName.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 80 || !/\p{L}/u.test(name) ||
      /\d{5,}/.test(name) || /[•∙·⋅…*]{2,}/u.test(name) ||
      /^(?:contato(?: sem nome)?|sem nome|desconhecid[oa]|n[aã]o informad[oa]|cliente|whatsapp|telefone|obrigad[oa]|me)$/i.test(name)) {
    return memory;
  }
  return { ...memory, name };
}

export function mergeSalesMemory(previous: SalesMemory, fresh: SalesMemory): SalesMemory {
  // Missing fields in a short reply must not erase earlier qualification.
  const merged = { ...parseSalesMemory(previous), ...parseSalesMemory(fresh) };
  if (fresh.quantityConfirmed === false) delete merged.quantity;
  return merged;
}

export function salesMemorySummary(memory: SalesMemory, status: string): string {
  return [
    memory.name,
    memory.profile && `Perfil: ${memory.profile}`,
    memory.niche && `Nicho: ${memory.niche}`,
    memory.companyName && `Empresa: ${memory.companyName}`,
    memory.goal && `Busca: ${memory.goal}`,
    memory.quantityConfirmed === false ? 'Quantidade a confirmar' : memory.quantity && `${memory.quantity} ingresso(s)`,
    memory.paymentMethod && (memory.paymentMethod === 'pix' ? 'Pix' : 'cartão'),
    memory.commitment && `Compra futura: ${memory.commitment.request} · ${memory.commitment.status === 'scheduled' ? `Lembrete combinado: ${commitmentLabel(memory.commitment.dueAt!)}` : memory.commitment.status === 'declined' ? 'Lembrete recusado' : memory.commitment.status === 'completed' ? 'Compromisso encerrado' : 'Aguardando combinar lembrete'}`,
    memory.objection && (memory.objectionStatus === 'historical'
      ? `Objeção anterior: ${memory.objection} (avançou para compra)` : `Objeção atual: ${memory.objection}`),
    status,
    memory.nextAction && `Próximo passo: ${memory.nextAction}`,
  ].filter(Boolean).join(' · ').slice(0, 1200);
}
