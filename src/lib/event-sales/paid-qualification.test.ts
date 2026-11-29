import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FABRICA_ACCOUNT_ID } from '@/lib/contacts/origin-tags';
import { enrollPaidQualification, PAID_QUALIFICATION_CHANNEL, PAID_QUALIFICATION_OPERATION } from './paid-qualification';
import { mergeSalesMemory, parseSalesMemory } from './memory';
import { applySemanticDialoguePlan, buildSemanticDialoguePrompt, type DialoguePlan } from './semantic-dialogue';
import { SS27, SS27_AGENT_BRIEF } from './ss27';
import { parseSimulatorInput } from './simulator';
import { resolvePurchaseDate } from './commitment';

const at='2026-11-10T15:00:00Z';
const input={accountId:FABRICA_ACCOUNT_ID,operationId:PAID_QUALIFICATION_OPERATION,
  channelId:PAID_QUALIFICATION_CHANNEL, contactCreatedAt:at,conversationCreatedAt:at,
  firstInboundAt:at,paidOrigin:true,hasOutbound:false,memory:{},stage:'new_lead'};
beforeEach(()=>{vi.stubEnv('FABI_PAID_QUALIFICATION_ENABLED','true');vi.stubEnv('FABI_PAID_QUALIFICATION_FROM',at);});
afterEach(()=>vi.unstubAllEnvs());
describe('new paid cohort enrollment and continuity',()=>{
  it('keeps an explicit future return date when the lead also says they cannot talk today',()=>{
    expect(resolvePurchaseDate('Pode falar comigo dia 11 às 15h? Hoje não posso conversar.',new Date(at)))
      .toBe('2026-11-11T18:00:00.000Z');
  });
  it('enrolls a fresh paid contact, retaining marker and optional profile across turns',()=>{
    const memory=enrollPaidQualification(input);
    expect(memory.paidQualificationVersion).toBe(1);
    expect(mergeSalesMemory(parseSalesMemory(memory),{profile:'Dentista',niche:'Odontologia'}))
      .toMatchObject({paidQualificationVersion:1,profile:'Dentista',niche:'Odontologia'});
  });
  it.each([
    {accountId:'other'}, {operationId:'other'}, {channelId:'other'}, {paidOrigin:false},
    {contactCreatedAt:'2026-11-09T12:00:00Z'}, {conversationCreatedAt:'2026-11-09T12:00:00Z'},
    {firstInboundAt:'2026-11-09T12:00:00Z'}, {firstInboundAt:'invalid'}, {hasOutbound:true},
    {memory:{introduced:true}}, {memory:{pricesShared:true}}, {memory:{paymentMethod:'pix' as const}},
    {stage:'link_sent'}, {stage:'purchased'},
  ])('preserves existing/base/human/advanced conversations: %j',change=>{
    const args={...input,...change};expect(enrollPaidQualification(args)).toBe(args.memory);
  });
  it('stays off without an explicit flag and valid cutoff',()=>{
    vi.stubEnv('FABI_PAID_QUALIFICATION_ENABLED','false');expect(enrollPaidQualification(input)).toEqual({});
    vi.stubEnv('FABI_PAID_QUALIFICATION_ENABLED','true');vi.stubEnv('FABI_PAID_QUALIFICATION_FROM','');
    expect(enrollPaidQualification(input)).toEqual({});
  });
  it('does not accept an incomplete cohort marker from JSON',()=>{
    expect(parseSalesMemory({paidQualificationVersion:1})).toEqual({});
  });
});

const facts={...SS27,agentBrief:SS27_AGENT_BRIEF};
const plan:DialoguePlan={input_kind:'customer',intent:'interested',reply:'O Summit aborda gestão, liderança e vendas. O que mais interessa a você?',
  next_step:'interest',information:'overview',fact_keys:['topics'],handoff_reason:'none',memory:{},
  name_correction:false,company_not_applicable:false,quantity:null,payment_method:null,evidence:[]};
describe('cohort-specific presentation without changing old dialogue',()=>{
  const state={memory:{},stage:'new_lead' as const,firstReply:true};
  it('removes conflicting first-price/card instructions only for the new paid cohort',()=>{
    const marked={...state,memory:enrollPaidQualification(input)};
    const prompt=buildSemanticDialoguePrompt(facts,marked);
    expect(prompt).toContain('Sem preço espontâneo');expect(prompt).toContain('profissão/papel');
    expect(prompt).not.toContain('Os palestrantes estão no card, enviado pelo servidor');
    expect(buildSemanticDialoguePrompt(facts,state)).toContain('Os palestrantes estão no card, enviado pelo servidor');
  });
  it('sends automatic overview card for existing chats but only requested card for new paid chats',()=>{
    const messages=[{role:'user' as const,content:'Quero conhecer o evento'}];
    expect(applySemanticDialoguePlan(plan,{facts,state,messages}).sendCreative).toBe(true);
    const marked={...state,memory:enrollPaidQualification(input)};
    expect(applySemanticDialoguePlan(plan,{facts,state:marked,messages}).sendCreative).toBe(false);
    expect(applySemanticDialoguePlan({...plan,information:'creative'},{facts,state:marked,messages}).sendCreative).toBe(true);
  });
  it('accepts new paid simulation mode without creating contacts or sending messages',()=>{
    expect(parseSimulatorInput({messages:[{role:'user',content:'Oi'}],newPaidLead:true})?.newPaidLead).toBe(true);
  });
});
