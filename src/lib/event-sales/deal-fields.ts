import type { SalesMemory } from './memory';
import type { EventSalesFacts } from './agent';
import { pixUnitPrice } from './pricing';

/** Opportunity value, never a receipt or a payment confirmation. */
export function eventSalesDealFields(memory: SalesMemory, facts: EventSalesFacts, contactName?: string | null) {
  const name = [memory.name, contactName].find(value => value && /\p{L}/u.test(value) && !/^(?:obrigad[oa]|me|desconhecido|sem nome)$/i.test(value.trim()));
  const price = memory.paymentMethod === 'pix' ? pixUnitPrice(facts, memory.quantity ?? 0)
    : memory.paymentMethod === 'card' ? facts.cardPrice : null;
  const value = memory.quantityConfirmed && memory.quantity && price !== null && Number.isFinite(price) && price >= 0
    ? Math.round(price * 100) * memory.quantity / 100 : 0;
  return { ...(name ? { title: name.trim().slice(0,160) } : {}), value, currency: 'BRL' };
}
