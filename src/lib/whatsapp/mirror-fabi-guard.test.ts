import { describe,it,expect,vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {guardFabiDelivery,beginFabiDelivery,fabiDeliveryFailure,reconcileFabiHumanActivity,FABI_DELIVERY_ACCOUNT} from './mirror-fabi-guard';
const job={id:'j',account_id:FABI_DELIVERY_ACCOUNT,event_sales_operation_id:'o'};
describe('delivery guard',()=>{
  it.each(['allowed','wait','cancel'])('honors %s immediately before sending',async decision=>{
    const db={rpc:vi.fn().mockResolvedValue({data:decision})} as unknown as SupabaseClient;
    expect(await guardFabiDelivery(db,job)).toBe(decision);
  });
  it('database outage is never permission to send',async()=>{
    const db={rpc:vi.fn().mockResolvedValue({error:{message:'offline'}})} as unknown as SupabaseClient;
    expect(await guardFabiDelivery(db,job)).toBe('wait');
  });
  it.each([{...job,account_id:'kleisso'},{...job,event_sales_operation_id:null}])('leaves unrelated sends unchanged',async other=>{
    const db={rpc:vi.fn()} as unknown as SupabaseClient;
    expect(await guardFabiDelivery(db,other)).toBe('allowed');expect(db.rpc).not.toHaveBeenCalled();
    expect(await beginFabiDelivery(db,other)).toBe('allowed');expect(db.rpc).not.toHaveBeenCalled();
  });
  it('checks the final atomic boundary and fails closed on lost response',async()=>{
    const db={rpc:vi.fn().mockResolvedValue({data:'allowed'})} as unknown as SupabaseClient;
    expect(await beginFabiDelivery(db,job)).toBe('allowed');
    expect(db.rpc).toHaveBeenCalledWith('begin_fabi_delivery',{p_job_id:'j'});
    vi.mocked(db.rpc).mockResolvedValueOnce({data:null,error:{message:'timeout'}} as never);
    expect(await beginFabiDelivery(db,job)).toBe('wait');
  });
  it('retries only before passing anything to the socket',()=>{
    expect(fabiDeliveryFailure(1,false,false)).toMatchObject({terminal:false,retryDelayMs:60000});
    expect(fabiDeliveryFailure(2,false,false)).toMatchObject({terminal:false,retryDelayMs:120000});
    expect(fabiDeliveryFailure(3,false,false).terminal).toBe(true);
    expect(fabiDeliveryFailure(1,true,false)).toMatchObject({terminal:true,reason:'delivery_uncertain_manual_review'});
    expect(fabiDeliveryFailure(1,false,true)).toMatchObject({terminal:true,reason:'invalid_recipient'});
  });
});

describe('phone activity after explicit Fabi resume', () => {
  const now = Date.parse('2026-10-28T18:21:00Z');
  const humanAt = now - 60_000;
  const delivery = { ...job, conversation_id: 'hyngrid' };
  const peers = ['peer@s.whatsapp.net', 'peer'];
  const resumed = { ai_last_human_at: new Date(humanAt).toISOString(), ai_paused_until: null };
  function database(data: unknown = resumed, error: unknown = null, duringRead = () => {}) {
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(async () => { duringRead(); return { data, error }; }) };
    return { db: { from: vi.fn(() => query) } as unknown as SupabaseClient, query };
  }
  const activity = () => new Map(peers.map(peer => [peer, { at: humanAt }]));

  it('reproduces the stale 30 minute cache and releases it after manual resume', async () => {
    const cache = activity();
    expect(peers.some(peer => cache.get(peer)!.at > now - 30 * 60_000)).toBe(true);
    const { db, query } = database();
    expect(await reconcileFabiHumanActivity(db, delivery, cache, peers, now)).toBe(false);
    expect(cache.size).toBe(0);
    expect(query.eq.mock.calls).toEqual([['id', 'hyngrid'], ['account_id', FABI_DELIVERY_ACCOUNT]]);
  });
  it('keeps the pause when the operator has not resumed', async () => {
    const cache = activity();
    const { db } = database({ ...resumed, ai_paused_until: new Date(now + 29 * 60_000).toISOString() });
    expect(await reconcileFabiHumanActivity(db, delivery, cache, peers, now)).toBe(true);
    expect(cache.size).toBe(2);
  });
  it('waits for an unpersisted phone event even if the database is active', async () => {
    const cache = activity();
    const { db } = database({ ...resumed, ai_last_human_at: new Date(humanAt - 1).toISOString() });
    expect(await reconcileFabiHumanActivity(db, delivery, cache, peers, now)).toBe(true);
    expect(cache.size).toBe(2);
  });
  it('preserves a newer intervention arriving during the database round trip', async () => {
    const cache = activity();
    const { db } = database(resumed, null, () => cache.set(peers[0], { at: now }));
    expect(await reconcileFabiHumanActivity(db, delivery, cache, peers, now)).toBe(true);
    expect(cache.get(peers[0])?.at).toBe(now);
  });
  it('keeps a concurrent event even with the same second timestamp', async () => {
    const cache = activity();
    const { db } = database(resumed, null, () => cache.set(peers[0], { at: humanAt }));
    expect(await reconcileFabiHumanActivity(db, delivery, cache, peers, now)).toBe(true);
    expect(cache.get(peers[0])?.at).toBe(humanAt);
  });
  it('does not clear another customer activity', async () => {
    const cache = activity(); cache.set('another-peer', { at: now });
    const { db } = database();
    expect(await reconcileFabiHumanActivity(db, delivery, cache, peers, now)).toBe(false);
    expect(cache.get('another-peer')?.at).toBe(now);
  });
  it.each([null, { ...resumed, ai_last_human_at: null }, { ...resumed, ai_last_human_at: 'invalid' },
    { ...resumed, ai_paused_until: 'invalid' }])('fails closed on missing/inconsistent state %j', async data => {
    const { db } = database(data);
    expect(await reconcileFabiHumanActivity(db, delivery, activity(), peers, now)).toBe(true);
  });
  it('fails closed on database errors', async () => {
    const { db } = database(resumed, { code: 'offline' });
    expect(await reconcileFabiHumanActivity(db, delivery, activity(), peers, now)).toBe(true);
  });
  it('fails closed on thrown transport errors', async () => {
    const { db } = database(resumed, null, () => { throw new Error('offline'); });
    expect(await reconcileFabiHumanActivity(db, delivery, activity(), peers, now)).toBe(true);
  });
  it.each([{ ...delivery, account_id: 'other' }, { ...delivery, event_sales_operation_id: null }])(
    'leaves manual delivery and other accounts untouched', async other => {
      const { db } = database();
      expect(await reconcileFabiHumanActivity(db, other, activity(), peers, now)).toBe(false);
      expect(db.from).not.toHaveBeenCalled();
    });
  it('does not query the database without pending activity for the recipient', async () => {
    const { db } = database();
    expect(await reconcileFabiHumanActivity(db, delivery, new Map(), peers, now)).toBe(false);
    expect(db.from).not.toHaveBeenCalled();
  });
});
