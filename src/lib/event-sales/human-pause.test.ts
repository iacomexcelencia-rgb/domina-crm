import { describe,it,expect,vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checkHumanTurn,humanTurnDecision,FABI_PAUSE_ACCOUNT,HumanPauseError } from './human-pause';
const now=Date.parse('2026-10-25T15:00:00Z');
describe('human pause',()=>{
  it('pauses new customer turns during the 30 minutes',()=>{
    expect(humanTurnDecision({ai_last_human_at:'2026-10-25T14:50:00Z',ai_paused_until:'2026-10-25T15:20:00Z'},'2026-10-25T14:55:00Z',now)).toBe('paused');
  });
  it('never replays a response superseded by a human even after expiry',()=>{
    expect(humanTurnDecision({ai_last_human_at:'2026-10-25T14:10:00Z',ai_paused_until:'2026-10-25T14:40:00Z'},'2026-10-25T14:00:00Z',now)).toBe('superseded');
  });
  it('allows fresh customer turns after pause expiry',()=>{
    expect(humanTurnDecision({ai_last_human_at:'2026-10-25T14:10:00Z',ai_paused_until:'2026-10-25T15:00:00Z'},'2026-10-25T14:50:00Z',now)).toBe('allowed');
  });
  it('does not query or modify Kleisso',async()=>{
    const db={from:vi.fn()} as unknown as SupabaseClient;
    expect(await checkHumanTurn(db,'3521eb49-6d9e-486c-9340-c401e0fe54bf','c','2026-10-25T15:00:00Z')).toBe(true);
    expect(db.from).not.toHaveBeenCalled();
  });
  it('fails closed on database failure',async()=>{
    const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),single:vi.fn().mockResolvedValue({error:new Error('offline')})};
    await expect(checkHumanTurn({from:()=>q} as unknown as SupabaseClient,FABI_PAUSE_ACCOUNT,'c',new Date().toISOString())).rejects.toThrow('offline');
  });
  it('defers instead of disabling AI permanently',async()=>{
    const q={select:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),single:vi.fn().mockResolvedValue({data:{ai_paused_until:new Date(Date.now()+60000).toISOString()}})};
    await expect(checkHumanTurn({from:()=>q} as unknown as SupabaseClient,FABI_PAUSE_ACCOUNT,'c',new Date().toISOString())).rejects.toBeInstanceOf(HumanPauseError);
  });
});
