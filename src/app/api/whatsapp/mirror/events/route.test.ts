import { beforeEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({after:vi.fn(),accept:vi.fn(),drain:vi.fn(),parse:vi.fn(),auth:vi.fn()}));
vi.mock('next/server',()=>({after:m.after}));
vi.mock('@/lib/whatsapp/mirror-inbox',()=>({acceptMirrorEvents:m.accept,drainMirrorInbox:m.drain,parseMirrorEvents:m.parse,validMirrorSecret:m.auth}));
import { POST } from './route';
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('MIRROR_WORKER_SECRET','test');m.auth.mockReturnValue(true);m.parse.mockReturnValue(['event']);});
const request=()=>new Request('https://example.org',{method:'POST',body:'{}'});
it('ACKs only after durable commit, before downstream execution',async()=>{
  m.accept.mockResolvedValue(['receipt']);const response=await POST(request());
  expect(response.status).toBe(202);expect(await response.json()).toMatchObject({durableAccepted:true,receipts:['receipt']});
  expect(m.drain).not.toHaveBeenCalled();expect(m.after).toHaveBeenCalledOnce();
});
it('returns retriable failure without false success',async()=>{m.accept.mockRejectedValue(new Error('DB'));expect((await POST(request())).status).toBe(503);expect(m.after).not.toHaveBeenCalled();});
it('rejects bad authentication before reading or writing events',async()=>{m.auth.mockReturnValue(false);expect((await POST(request())).status).toBe(401);expect(m.parse).not.toHaveBeenCalled();});
it('rejects malformed payload with no writes',async()=>{m.parse.mockImplementation(()=>{throw new Error('invalid');});expect((await POST(request())).status).toBe(400);expect(m.accept).not.toHaveBeenCalled();});
