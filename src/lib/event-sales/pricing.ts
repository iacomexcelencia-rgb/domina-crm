import type { EventSalesFacts } from './agent';
import { BLACK_SUMMIT_DEADLINE, BLACK_SUMMIT_EXPIRES_AT } from './black-summit';

type PriceFacts = Pick<EventSalesFacts, 'name' | 'pixPrice' | 'cardPrice'>;

export const SS27_PAYMENT_PAGE = 'https://fabricadementores.vercel.app/';
export function hasSs27CurrentOffer(facts: PriceFacts): boolean {
  return facts.name === 'Sergipe Summit 2027' && facts.pixPrice === 447 && facts.cardPrice === 497;
}
export function usesSs27PaymentPage(facts: EventSalesFacts): boolean {
  return hasSs27CurrentOffer(facts) && facts.pixUrl === SS27_PAYMENT_PAGE && facts.cardUrl === SS27_PAYMENT_PAGE;
}
export function cardInstallmentAmount(facts: PriceFacts): number { return facts.cardPrice / 4; }

/** The organizer's approved lot-zero offer applies only while its base prices match. */
export function hasSs27LotZeroOffer(facts: PriceFacts): boolean {
  return facts.name === 'Sergipe Summit 2027' && facts.pixPrice === 347 && facts.cardPrice === 397;
}

export function hasSs27BlackOffer(facts: PriceFacts): boolean {
  return facts.name === 'Sergipe Summit 2027' && facts.pixPrice === 299 && facts.cardPrice === 397;
}

/** The organizer kept the card terms when changing the Pix campaign. */
export function hasSs27CardInstallments(facts: PriceFacts): boolean {
  return hasSs27LotZeroOffer(facts) || hasSs27BlackOffer(facts) || hasSs27CurrentOffer(facts);
}

export function isSs27BlackExpired(facts: PriceFacts, now = new Date()): boolean {
  // The approved deadline is a calendar date in Aracaju, with no advertised hour.
  return hasSs27BlackOffer(facts) && now.getTime() >= Date.parse(BLACK_SUMMIT_EXPIRES_AT);
}

export function pixUnitPrice(facts: PriceFacts, quantity: number): number {
  if (hasSs27CurrentOffer(facts) && quantity >= 5) return 399;
  return hasSs27LotZeroOffer(facts) && quantity >= 5 ? 299 : facts.pixPrice;
}

export function isPublishedGroupOfferQuestion(text: string, facts: PriceFacts): boolean {
  if ((!hasSs27LotZeroOffer(facts) && !hasSs27CurrentOffer(facts)) || !/desconto|condi[cç][aã]o|pre[cç]o|valor|quanto|custa/i.test(text)) return false;
  if (/(?:cinco|5)\s+ou\s+mais/i.test(text)) return true;
  const match = text.match(/\b(\d{1,3}|cinco|seis|sete|oito|nove|dez)\s+(?:ingressos?|inscri[cç][oõ]es|pessoas?)\b/i);
  const count = match?.[1] ? ({cinco:5,seis:6,sete:7,oito:8,nove:9,dez:10} as Record<string, number>)[match[1].toLowerCase()] ?? Number(match[1]) : 0;
  return count >= 5 && count <= 100;
}

export function priceOfferText(facts: PriceFacts): string {
  if (hasSs27CurrentOffer(facts)) return 'Individual: R$ 447,00 no Pix ou 4x de R$ 124,25 sem juros no cartão, total R$ 497,00 por inscrição. Para 5 inscrições ou mais: R$ 399,00 por pessoa, em um único Pix pela chave CNPJ disponível na página de pagamento; 5 ingressos totalizam R$ 1.995,00. O desconto de grupo não se aplica aos links individuais. A Black individual terminou em 13/11/2026; não está vigente e não pode ser prorrogada.';
  if (isSs27BlackExpired(facts)) return `A Black Summit de R$ 299,00 no Pix encerrou em ${BLACK_SUMMIT_DEADLINE}. A equipe precisa confirmar o valor atual do Pix antes do pagamento. No cartão: 4x de R$ 99,25 sem juros, total R$ 397,00 por inscrição.`;
  if (hasSs27BlackOffer(facts)) return [
    `BLACK SUMMIT — condição válida até ${BLACK_SUMMIT_DEADLINE}.`,
    'No Pix: R$ 299,00 por inscrição, desde uma inscrição.',
    'No cartão: 4x de R$ 99,25 sem juros, total R$ 397,00 por inscrição.',
  ].join('\n');
  if (hasSs27LotZeroOffer(facts)) return [
    'CONDIÇÃO ESPECIAL LOTE ZERO',
    '💳 No cartão: 4x de R$ 99,25, total R$ 397,00 sem juros por inscrição.',
    '💠 No Pix: R$ 347,00 por inscrição.',
    'Para 5 inscrições ou mais: R$ 299,00 por inscrição no Pix!',
  ].join('\n');
  return `O ingresso está R$ ${facts.pixPrice.toFixed(2).replace('.', ',')} no Pix ou R$ ${facts.cardPrice.toFixed(2).replace('.', ',')} no cartão.`;
}
