import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn(),inbound:vi.fn(),contact:vi.fn(),group:vi.fn(),groupMessage:vi.fn()}));
vi.mock('@/lib/flows/admin-client',()=>({supabaseAdmin:()=>mock}));
vi.mock('./inbound',()=>({handleNormalizedInboundMessage:mock.inbound,handleNormalizedContactNameUpdate:mock.contact}));
vi.mock('./groups',()=>({handleNormalizedGroupMessage:mock.groupMessage,upsertWhatsAppGroup:mock.group}));
import { acceptMirrorEvents, drainMirrorInbox, mirrorFailureCode, parseMirrorEvents, processMirrorReceipt, validMirrorSecret } from './mirror-inbox';
const msg={accountId:'11111111-1111-1111-1111-111111111111',whatsappConfigId:'22222222-2222-2222-2222-222222222222',
  from:'5579999999999',provider:'baileys',providerMessageId:'example-id',type:'text',text:'fixture'};
beforeEach(()=>{vi.resetAllMocks();});
describe('Mirror reception contract',()=>{
  it('deduplicates a message independently of mutable profile name and retries',()=>{
    const a=parseMirrorEvents({message:msg})[0];
    const b=parseMirrorEvents({message:{...msg,contactName:'Updated name'}})[0];
    expect(a.event_key).toBe(b.event_key);
  });
  it('separates phone direction, peers and mutable snapshots',()=>{
    const key=parseMirrorEvents({message:msg})[0].event_key;
    expect(parseMirrorEvents({message:{...msg,direction:'phone_outbound'}})[0].event_key).not.toBe(key);
    expect(parseMirrorEvents({message:{...msg,from:'5579888888888'}})[0].event_key).not.toBe(key);
    const contact={...msg,phone:msg.from,contactName:'A'};
    expect(parseMirrorEvents({deliveryId:'one',contact})[0].event_key).toBe(parseMirrorEvents({deliveryId:'one',contact})[0].event_key);
    expect(parseMirrorEvents({deliveryId:'two',contact})[0].event_key).not.toBe(parseMirrorEvents({deliveryId:'one',contact})[0].event_key);
  });
  it.each([null,{}, {message:{...msg,accountId:'bad'}},{message:{...msg,provider:'meta'}},
    {message:{...msg,whatsappConfigId:null}},{message:{...msg,text:{}}},{message:{...msg,timestamp:'bad'}},
    {message:{...msg,direction:'crm_outbound'}},{messages:Array.from({length:201},()=>msg)}])('rejects malformed batch %j',body=>{
    expect(()=>parseMirrorEvents(body)).toThrow();
  });
  it('rejects wrong or missing credentials even in local development',()=>{
    vi.stubEnv('MIRROR_WORKER_SECRET','correct');
    expect(validMirrorSecret(new Request('http://localhost',{headers:{'x-mirror-worker-secret':'wrong'}}))).toBe(false);
    expect(validMirrorSecret(new Request('http://localhost',{headers:{'x-mirror-worker-secret':'correct'}}))).toBe(true);
    vi.unstubAllEnvs();
  });
  it('does not acknowledge a failed or incomplete DB transaction',async()=>{
    mock.rpc.mockResolvedValueOnce({error:{code:'fail'}}).mockResolvedValueOnce({data:[]});
    const events=parseMirrorEvents({message:msg});
    await expect(acceptMirrorEvents(events)).rejects.toBeDefined();
    await expect(acceptMirrorEvents(events)).rejects.toThrow('Incomplete');
  });
  it('keeps failure logs free from customer content',()=>{
    expect(mirrorFailureCode(new Error('private payload'))).toBe('processing_failed');
    expect(mirrorFailureCode({code:'23505',details:'private'})).toBe('23505');
  });
  it('ignores only empty WhatsApp ephemeral sync notifications, not customer replies',async()=>{
    const raw={message:{message:{protocolMessage:{type:'EPHEMERAL_SYNC_RESPONSE'},messageContextInfo:{}}}};
    const receipt=(message:Record<string,unknown>)=>({
      ...parseMirrorEvents({message:{...msg,...message}})[0],id:'receipt',attempts:1,progress:{},
    });
    await processMirrorReceipt(receipt({text:null,raw}), 'worker');
    expect(mock.inbound).not.toHaveBeenCalled();

    await processMirrorReceipt(receipt({text:'Sim, pode enviar os detalhes',raw}), 'worker');
    await processMirrorReceipt(receipt({text:null,raw:{message:{message:{conversation:'Olá'}}}}), 'worker');
    await processMirrorReceipt(receipt({text:null,type:'image',mediaUrl:'/media/photo',raw}), 'worker');
    await processMirrorReceipt(receipt({text:null,raw:{message:{message:{protocolMessage:{type:'OTHER'}}}}}), 'worker');
    expect(mock.inbound).toHaveBeenCalledTimes(4);
  });
  it.each(['MESSAGE_EDIT', 2])('keeps encrypted edit %s out of the chat and AI input', async secretEncType => {
    const raw = { message: { message: {
      messageContextInfo: {}, secretEncryptedMessage: { secretEncType, targetMessageKey: { id: 'original' } },
    } } };
    const receipt = (message: Record<string, unknown>) => ({
      ...parseMirrorEvents({ message: { ...msg, raw, ...message } })[0], id: 'receipt', attempts: 1, progress: {},
    });
    await processMirrorReceipt(receipt({ text: null }), 'worker');
    expect(mock.inbound).not.toHaveBeenCalled();
    await processMirrorReceipt(receipt({ text: 'Consultoria empresarial.' }), 'worker');
    expect(mock.inbound).toHaveBeenCalledOnce();
  });
  it('preserves the scoped ephemeral-setting filter in production', async () => {
    const raw = { message: { message: { protocolMessage: { type: 'EPHEMERAL_SETTING' } } } };
    const receipt = { ...parseMirrorEvents({ message: { ...msg, raw, text: null,
      accountId: '871ea986-9d9b-4d7b-a0f8-da44687a1de3',
      whatsappConfigId: 'f1f4d673-9485-4cae-bab6-852ded669c11',
    } })[0], id: 'receipt', attempts: 1, progress: {} };
    await processMirrorReceipt(receipt, 'worker');
    expect(mock.inbound).not.toHaveBeenCalled();
  });
  it.each([1,12])('retains failure with retry/dead-letter at attempt %i',async attempts=>{
    const receipt={...parseMirrorEvents({message:msg})[0],id:'receipt',attempts,progress:{}};
    mock.rpc.mockResolvedValueOnce({data:[receipt]}).mockResolvedValue({data:[]});
    mock.inbound.mockRejectedValue(new Error('database unavailable'));
    const chain={update:vi.fn(),eq:vi.fn(),select:vi.fn(),single:vi.fn().mockResolvedValue({data:{id:'receipt'}})};
    chain.update.mockReturnValue(chain);chain.eq.mockReturnValue(chain);chain.select.mockReturnValue(chain);mock.from.mockReturnValue(chain);
    const result=await drainMirrorInbox();
    expect(result[attempts===12?'failed':'retrying']).toBe(1);
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({status:attempts===12?'failed':'pending',locked_by:null}));
    expect(chain.eq).toHaveBeenCalledWith('locked_by',expect.any(String));
  });
  it('processes groups without ever entering the individual AI handler',async()=>{
    const receipt={...parseMirrorEvents({groupMessage:{accountId:msg.accountId,whatsappConfigId:msg.whatsappConfigId,
      groupJid:'123@g.us',providerMessageId:'group-id',direction:'participant_inbound',type:'text'}})[0],id:'receipt',attempts:1,progress:{}};
    mock.rpc.mockResolvedValueOnce({data:[receipt]}).mockResolvedValue({data:[]});mock.groupMessage.mockResolvedValue('stored');
    const chain={update:vi.fn(),eq:vi.fn(),select:vi.fn(),single:vi.fn().mockResolvedValue({data:{id:'receipt'}})};
    chain.update.mockReturnValue(chain);chain.eq.mockReturnValue(chain);chain.select.mockReturnValue(chain);mock.from.mockReturnValue(chain);
    expect((await drainMirrorInbox()).completed).toBe(1);expect(mock.inbound).not.toHaveBeenCalled();
  });
});
