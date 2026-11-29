import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleEventSalesInbound } from './inbound';
import { SS27 } from './ss27';
import { FABRICA_ACCOUNT_ID } from '@/lib/contacts/origin-tags';
import { PAID_QUALIFICATION_OPERATION } from './paid-qualification';

const mocks = vi.hoisted(() => ({
  writes: [] as Array<{table:string; method:string; value:unknown}>,
  rows: {} as Record<string, unknown>,
  decide: vi.fn(), human: vi.fn(), send: vi.fn(), rpc: vi.fn(),
  newerCustomerMessages: 0,
}));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({
  from: (table: string) => {
    const result = () => ({data:mocks.rows[table] ?? null,error:null,count:table === 'messages' ? mocks.newerCustomerMessages : 0});
    const chain = {
      select: () => chain, eq: () => chain, gt: () => chain, is: () => chain,
      in: () => chain, not: () => chain, or: () => chain, order: () => chain, limit: () => chain,
      single: async () => result(), maybeSingle: async () => result(),
      update: (value: unknown) => {mocks.writes.push({table,method:'update',value});return chain;},
      insert: (value: unknown) => {mocks.writes.push({table,method:'insert',value});return chain;},
      upsert: (value: unknown) => {mocks.writes.push({table,method:'upsert',value});return chain;},
      then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
    };
    return chain;
  }, rpc:mocks.rpc,
}) }));
vi.mock('@/lib/ai/config', () => ({loadAiConfig: async () => ({provider:'openai',model:'test'})}));
vi.mock('@/lib/whatsapp/send-message', () => ({sendMessageToConversation:mocks.send}));
vi.mock('@/lib/product-access/runtime', () => ({isAccountFeatureEnabled: async () => true}));
vi.mock('./human-pause', () => ({checkHumanTurn:mocks.human,HumanPauseError:class extends Error{}}));
vi.mock('./context', () => ({buildEventSalesContext: async () => [{role:'user',content:'Mensagem de teste'}]}));
vi.mock('./turn', async importOriginal => ({...await importOriginal<typeof import('./turn')>(),resolveEventSalesDecision:mocks.decide}));

const input = {accountId:'account',whatsappConfigId:'channel',contactId:'contact',conversationId:'conversation',ownerUserId:'owner',
  text:'Olá! Você entrou em contato com nosso setor financeiro. Em instantes retornaremos.',contentType:'text',inboundAt:new Date().toISOString()};

beforeEach(() => {
  vi.clearAllMocks(); mocks.writes.length=0; mocks.newerCustomerMessages=0;
  mocks.rows = {
    event_sales_operations:{id:'operation',status:'running',ai_enabled:true,pipeline_id:'pipeline',
      stage_ids:{new_lead:'new',conversation:'talk'},name:SS27.name,event_url:SS27.eventUrl,
      pix_price:347,card_price:397,knowledge_text:SS27.knowledgeText,agent_brief:''},
    event_sales_recipients:{id:'recipient'},contacts:{name:'João'},
    conversations:{assigned_agent_id:null,ai_autoreply_disabled:false,ai_reply_count:0},
  };
  mocks.human.mockResolvedValue(true); mocks.rpc.mockResolvedValue({data:false,error:null});
  mocks.decide.mockResolvedValue({intent:'greeting',reply:'',quantity:null,paymentMethod:null,handoff:false,ignoreAutomaticInput:true});
});

describe('semantic service notices in the actual inbound handler', () => {
  it('does not write lead activity, cancel reminders, create a card, claim or send', async () => {
    expect(await handleEventSalesInbound(input)).toBe(true);
    expect(mocks.decide).toHaveBeenCalledOnce();
    expect(mocks.writes).toEqual([]);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it('still processes a personal answer after classification', async () => {
    mocks.decide.mockResolvedValue({intent:'question',reply:'O evento será no Vidam Hotel. Em que área você atua?',
      quantity:null,paymentMethod:null,handoff:false,dialogueEngine:'semantic',memory:{introduced:true}});
    expect(await handleEventSalesInbound({...input,text:'Trabalho no financeiro. Onde será o evento?'})).toBe(true);
    expect(mocks.writes.some(w=>w.table==='event_sales_recipients' && (w.value as {status:string}).status==='replied')).toBe(true);
    expect(mocks.writes.some(w=>w.table==='deals' && w.method==='insert')).toBe(true);
  });
  it('preserves a human pause before calling the model or writing', async () => {
    mocks.human.mockResolvedValue(false);
    expect(await handleEventSalesInbound(input)).toBe(true);
    expect(mocks.decide).not.toHaveBeenCalled(); expect(mocks.writes).toEqual([]);
  });
  it('records a Fabi handoff through the same RPC that queues the team alerts', async () => {
    mocks.rows.event_sales_operations = {
      ...(mocks.rows.event_sales_operations as object), id: PAID_QUALIFICATION_OPERATION, created_by: 'owner',
    };
    mocks.decide.mockResolvedValue({ intent: 'human_help', reply: 'Vou chamar a equipe.',
      quantity: null, paymentMethod: null, handoff: true });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    await expect(handleEventSalesInbound({ ...input, accountId: FABRICA_ACCOUNT_ID,
      text: 'Quero falar com uma pessoa.' })).resolves.toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith('record_fabi_handoff', {
      p_operation_id: PAID_QUALIFICATION_OPERATION, p_conversation_id: input.conversationId,
      p_source_at: input.inboundAt, p_reason: 'team_support',
    });
  });
});
