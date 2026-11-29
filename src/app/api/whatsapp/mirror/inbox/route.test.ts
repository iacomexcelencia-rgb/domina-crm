import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({drain:vi.fn(),valid:vi.fn()}));
vi.mock('@/lib/whatsapp/mirror-inbox',()=>({drainMirrorInbox:mocks.drain,validMirrorSecret:mocks.valid}));
import { POST } from './route';
beforeEach(()=>{mocks.drain.mockReset();mocks.valid.mockReturnValue(false);});
describe('Mirror recovery route',()=>{
  it('never drains without a worker credential',async()=>{
    const res=await POST(new Request('https://app.test/api/whatsapp/mirror/inbox',{method:'POST'}));
    expect(res.status).toBe(401);expect(mocks.drain).not.toHaveBeenCalled();
  });
  it('accepts authenticated worker recovery without a user cookie',async()=>{
    mocks.valid.mockReturnValue(true);mocks.drain.mockResolvedValue({completed:0,retrying:0,failed:0});
    const res=await POST(new Request('https://app.test/api/whatsapp/mirror/inbox',{method:'POST'}));
    expect(res.status).toBe(200);expect(mocks.drain).toHaveBeenCalledTimes(1);
  });
});
