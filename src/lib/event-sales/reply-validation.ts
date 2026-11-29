import type {EventSalesFacts} from './agent';
import {approvedSalesFacts} from './grounding';
import {hasSs27CardInstallments, cardInstallmentAmount, hasSs27CurrentOffer, isSs27BlackExpired, pixUnitPrice} from './pricing';

/** Financial destinations remain server-rendered; this checks model-authored copy. */
export function assertSalesReplyGrounded(reply:string,facts:EventSalesFacts,options:{allowEventUrl?:boolean;quantity?:number|null}={}) {
  if ((hasSs27CurrentOffer(facts)||isSs27BlackExpired(facts)) && /\bblack\b/i.test(reply) &&
      !/\b(?:terminou|encerrou|encerrad[ao]|expirou|vencid[ao])\b/i.test(reply)) {
    throw new Error('A Black terminou em13/11; não anuncie essa oferta como vigente');
  }
  // Validate generated commercial copy, never classify the customer's intent.
  if ((hasSs27CurrentOffer(facts)||isSs27BlackExpired(facts)) &&
      /(?:at[eé]|v[aá]lid[ao].{0,25})\s*(?:hoje\s*[,—-]?\s*)?13\s*\/\s*11/i.test(reply)) {
    throw new Error('Prazo13/11 encerrado; use somente a condição atual');
  }
  if((facts.pixKey&&reply.replace(/\D/g,'').includes(facts.pixKey.replace(/\D/g,'')))||/\bCNPJ\b/i.test(reply)) {
    throw new Error('Remova chave Pix/favorecido de reply. Dados de pagamento exigem escolha explícita e renderização do servidor');
  }
  const money=(text:string)=>[...text.matchAll(/R\$\s*(\d[\d.]*(?:,\d{1,2})?)/g)].map(m=>Number(m[1].replaceAll('.','').replace(',','.')));
  const approvedText=Object.values(approvedSalesFacts(facts)).join('\n');
  const amounts=money(approvedText);
  const quantities=options.quantity===undefined?Array.from({length:100},(_,i)=>i+1):options.quantity?[options.quantity]:[];
  for(const count of quantities){
    amounts.push(Math.round(pixUnitPrice(facts,count)*100)*count/100,Math.round(facts.cardPrice*100)*count/100);
    if(hasSs27CardInstallments(facts))amounts.push(cardInstallmentAmount(facts)*count);
  }
  if(money(reply).some(amount=>!amounts.includes(amount)))throw new Error('Valor não aprovado na resposta');
  const urls=reply.match(/https?:\/\/[^\s<>()]+/gi)??[];
  if(urls.some(url=>options.allowEventUrl===false||url.replace(/[.,;!?]+$/,'')!==facts.eventUrl))throw new Error('URL não aprovada na resposta');
  if([...reply.matchAll(/\d+(?:[.,]\d+)?\s*%/g)].some(m=>!`${approvedText}\n${facts.knowledgeText}`.includes(m[0])))throw new Error('Percentual não aprovado na resposta');
}
