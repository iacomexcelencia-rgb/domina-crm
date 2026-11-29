import type {EventSalesFacts} from './agent';
import {isSs27BlackExpired,hasSs27CurrentOffer} from './pricing';
export function commercialClock(facts:EventSalesFacts, now=new Date()):string {
  const local=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',dateStyle:'short',timeStyle:'short'}).format(now);
  return `Data comercial atual: ${local}, America/Fortaleza. Mensagens anteriores não definem o preço atual. ${isSs27BlackExpired(facts)||hasSs27CurrentOffer(facts)?'A Black individual terminou em 13/11/2026; não ofereça preço antigo, prorrogação ou prazo vencido como atual.':''}`;
}
