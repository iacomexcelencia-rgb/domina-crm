import {describe,it,expect,vi,beforeEach} from 'vitest';
import type {SupabaseClient} from '@supabase/supabase-js';
import {AiError} from '@/lib/ai/types';
const mocks=vi.hoisted(()=>({generate:vi.fn(),context:vi.fn(),config:vi.fn(),enabled:vi.fn()}));
vi.mock('@/lib/ai/generate',()=>({generateReply:mocks.generate}));
vi.mock('@/lib/ai/config',()=>({loadAiConfig:mocks.config}));
vi.mock('@/lib/product-access/runtime',()=>({isAccountFeatureEnabled:mocks.enabled}));
vi.mock('./context',async importOriginal=>({...await importOriginal<typeof import('./context')>(),buildEventSalesContext:mocks.context}));
import {drainEventSalesFollowUps,composeEventSalesFollowup,followupOutcome,renderContextualFollowup} from './followups';
import {parseSalesMemory} from './memory';
import {SS27,SS27_AGENT_BRIEF} from './ss27';
function dbMock(queue='queued') {
  const rpc=vi.fn(async(name:string)=>({data:name==='claim_fabi_followup'?[{id:'f',claim_token:'t',account_id:'a',operation_id:'o',deal_id:'d',conversation_id:'c',contact_id:'contact-1',step:1}]:name==='queue_fabi_followup'?queue:true,error:null}));
  const from=vi.fn((table:string)=>{
    const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),gt:vi.fn().mockReturnThis(),limit:vi.fn().mockResolvedValue({data:[],error:null}),update:vi.fn().mockReturnThis(),lt:vi.fn().mockResolvedValue({error:null}),maybeSingle:vi.fn().mockResolvedValue({data:{name:'NAYANE SANTOS'},error:null}),single:vi.fn().mockResolvedValue({data:table==='deals'?{status:'open',stage_id:'link',event_sales_context:{}}:{status:'running',ai_enabled:true,stage_ids:{link_sent:'link'},name:SS27.name,knowledge_text:SS27.knowledgeText,agent_brief:SS27_AGENT_BRIEF,pix_price:SS27.pixPrice,card_price:SS27.cardPrice},error:null})};return q;
  });return {rpc,from};
}
beforeEach(()=>{vi.clearAllMocks();mocks.config.mockResolvedValue({});mocks.enabled.mockResolvedValue(true);mocks.context.mockResolvedValue([{role:'assistant',content:'Humano: combinamos Pix'},{role:'user',content:'Obrigado'}]);mocks.generate.mockResolvedValue({text:JSON.stringify({send:true,reply:'Olá, Nayane! Você conseguiu concluir a compra ou ficou alguma dificuldade?',next_step:'payment_support'})});});
describe('follow-up retries and context',()=>{
  it('sends the approved checkout at the explicitly agreed card-link reminder and keeps the purpose through memory parsing',()=>{
    const commitment={status:'scheduled',key:'k',request:'Enviar link no dia 05',consent:true,dueAt:'2026-11-05T13:00:00Z',purpose:'send_card_checkout'};
    const memory=parseSalesMemory({name:'Bruno',quantity:1,quantityConfirmed:true,paymentMethod:'card',commitment});
    const facts={...SS27,agentBrief:SS27_AGENT_BRIEF};
    const args={messages:[{role:'user' as const,content:'Dia 05.'}],facts,memory,stage:'interested',reminderAt:commitment.dueAt};
    expect(renderContextualFollowup(args)).toContain(SS27.cardUrl);
    expect(renderContextualFollowup({...args,messages:[{role:'assistant',content:SS27.cardUrl}]})).not.toContain(SS27.cardUrl);
    expect(()=>renderContextualFollowup({...args,facts:{...facts,cardUrl:''}})).toThrow();
  });
  it('enqueues transactionally using a fresh history and lease',async()=>{
    const db=dbMock();await drainEventSalesFollowUps(db as unknown as SupabaseClient,'a');
    expect(mocks.context).toHaveBeenCalledWith(db,'c');
    expect(mocks.generate.mock.calls[0][0].messages[0].content).toContain('combinamos Pix');
    expect(mocks.generate.mock.calls[0][0].systemPrompt).toContain('"name":"NAYANE SANTOS"');
    expect(db.rpc).toHaveBeenCalledWith('queue_fabi_followup',{p_id:'f',p_token:'t',p_text:expect.stringMatching(/^Olá, Nayane!.*concluir.*dificuldade\?$/)});
  });
  it('provider outage retries rather than skipping',async()=>{
    mocks.generate.mockRejectedValue(new Error('429'));const db=dbMock();await drainEventSalesFollowUps(db as unknown as SupabaseClient);
    expect(db.rpc).toHaveBeenCalledWith('finish_fabi_followup_attempt',expect.objectContaining({p_outcome:'retry',p_token:'t'}));
  });
  it('honors a long provider retry-after without enqueueing or marking a follow-up sent',async()=>{
    mocks.generate.mockRejectedValue(new AiError('rate limit',{code:'rate_limited',retryAfterMs:180000}));
    const db=dbMock();const before=Date.now();await drainEventSalesFollowUps(db as unknown as SupabaseClient,'a');
    expect(db.rpc).toHaveBeenCalledWith('finish_fabi_followup_attempt',expect.objectContaining({p_outcome:'retry',p_reason:'provider_rate_limited'}));
    const calls=db.from.mock.results.map(result=>result.value);
    const deferred=calls.find(q=>q.update.mock.calls.length);
    expect(deferred).toBeDefined();
    expect(Date.parse(deferred.update.mock.calls[0][0].due_at)).toBeGreaterThanOrEqual(before+180000);
    expect(deferred.eq).toHaveBeenCalledWith('status','pending');
    expect(deferred.eq).toHaveBeenCalledWith('account_id','a');
    expect(db.rpc.mock.calls.some(x=>x[0]==='queue_fabi_followup')).toBe(false);
  });
  it('no follow-up needed is not a network retry',async()=>{
    mocks.generate.mockResolvedValue({text:'{"send":false,"reply":"","next_step":"none"}'});const db=dbMock();await drainEventSalesFollowUps(db as unknown as SupabaseClient);
    expect(db.rpc).toHaveBeenCalledWith('finish_fabi_followup_attempt',expect.objectContaining({p_outcome:'skipped'}));
    expect(db.rpc.mock.calls.some(x=>x[0]==='queue_fabi_followup')).toBe(false);
  });
  it.each(['human_pause','context_changed','channel_offline','outside_hours'])('defers %s without consuming error retries',async reason=>{
    const db=dbMock(reason);await drainEventSalesFollowUps(db as unknown as SupabaseClient);
    expect(db.rpc).toHaveBeenCalledWith('finish_fabi_followup_attempt',expect.objectContaining({p_outcome:'defer',p_reason:reason}));
  });
  it.each(['opted_out','paid_or_closed','customer_replied','human_handoff','expired'])('cancels %s',reason=>expect(followupOutcome(reason)).toBe('cancelled'));
  it('rejects invented URLs and retries generation safely',async()=>{
    mocks.generate.mockResolvedValue({text:'{"send":true,"reply":"https://fake.invalid"}'});const db=dbMock();await drainEventSalesFollowUps(db as unknown as SupabaseClient);
    expect(db.rpc).toHaveBeenCalledWith('finish_fabi_followup_attempt',expect.objectContaining({p_outcome:'retry'}));
  });
  it('preserves a grounded model-authored follow-up rather than replacing it with a theme menu',async()=>{
    const text='Nicácia, gestão de processos e atendimento podem ajudar na sua atuação na estética. Quer esclarecer algum ponto do conteúdo?';
    mocks.generate.mockResolvedValue({text:JSON.stringify({send:true,reply:text,next_step:'clarify'})});
    expect(await composeEventSalesFollowup({config:{} as never,facts:{...SS27,agentBrief:''},messages:[{role:'user',content:'Gestão e vendas. Sou autônoma na estética.'}],memory:{name:'Nicácia',goal:'Gestão e vendas'},stage:'conversation',step:1})).toBe(text);
  });
  it('revises invalid financial copy instead of sending it or falling back to a generic template',async()=>{
    mocks.generate.mockResolvedValueOnce({text:JSON.stringify({send:true,reply:'Hoje fica R$ 200 no Pix.',next_step:'clarify'})});
    const safe='Posso te ajudar com alguma dúvida sobre a participação do grupo?';
    mocks.generate.mockResolvedValueOnce({text:JSON.stringify({send:true,reply:safe,next_step:'clarify'})});
    expect(await composeEventSalesFollowup({config:{} as never,facts:{...SS27,agentBrief:''},messages:[],memory:{},stage:'conversation',step:1})).toBe(safe);
    expect(mocks.generate).toHaveBeenCalledTimes(2);
  });
  it('does not bring a dated commitment forward, even if a model would send',async()=>{
    const commitment={status:'scheduled' as const,key:'k',request:'Dia 05',consent:true,dueAt:new Date(Date.now()+86400000).toISOString(),purpose:'send_card_checkout' as const};
    expect(await composeEventSalesFollowup({config:{} as never,facts:{...SS27,agentBrief:''},messages:[],memory:{commitment},stage:'interested',step:1})).toBeNull();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('rejects a payment-method question with no confirmed quantity',async()=>{
    mocks.generate.mockResolvedValue({text:JSON.stringify({send:true,reply:'Prefere Pix ou cartão?',next_step:'payment_method'})});
    await expect(composeEventSalesFollowup({config:{} as never,facts:{...SS27,agentBrief:''},messages:[],memory:{},stage:'conversation',step:1})).rejects.toThrow('quantidade confirmada');
  });
});
