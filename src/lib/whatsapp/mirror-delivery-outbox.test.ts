import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MirrorDeliveryOutbox, mirrorDeliveryAcknowledged } from './mirror-delivery-outbox';

const folders: string[]=[];
async function fixture() { const root=await mkdtemp(path.join(tmpdir(),'domina-outbox-test-')); folders.push(root); return root; }
afterEach(async()=>{ for(const folder of folders.splice(0)) await rm(folder,{ recursive:true,force:true }); });
const ack=()=>Promise.resolve(Response.json({success:true,durableAccepted:true,receipts:['receipt']} ,{status:202}));
describe('Mirror durable transport',()=>{
  it('retains a replaced session without blocking the current generation',async()=>{
    const root=await fixture();const box=new MirrorDeliveryOutbox(root,'secret');
    await box.enqueue({config:{id:'channel'},generation:1,key:{remoteJid:'peer'}});
    await box.enqueue({config:{id:'channel'},generation:2,key:{remoteJid:'peer'}});
    const result=await box.drain(async payload=>{if(payload.generation===1)throw Error('replaced');return ack();});
    expect(result).toEqual({pending:1,delivered:1,quarantined:0});
  });
  it('keeps each peer ordered through backoff without blocking another peer',async()=>{
    const root=await fixture();let now=1000;const box=new MirrorDeliveryOutbox(root,'secret',()=>now);
    const message=(from:string,text:string)=>({message:{whatsappConfigId:'channel',from,text}});
    await box.enqueue(message('A','first')); await box.enqueue(message('A','second')); await box.enqueue(message('B','third'));
    const seen:string[]=[];
    await box.drain(async payload=>{const m=payload.message as {text:string};seen.push(m.text);if(m.text==='first')throw Error('temporary');return ack();});
    expect(seen).toEqual(['first','third']);
    expect((await box.drain(ack)).pending).toBe(2);
    now+=3000;
    await new MirrorDeliveryOutbox(root,'secret',()=>now).drain(async payload=>{seen.push((payload.message as {text:string}).text);return ack();});
    expect(seen).toEqual(['first','third','first','second']);
  });
  it.each([
    [200,{success:true,results:[{ok:false}]},false],
    [200,{success:true,results:[{ok:true}],contactResults:[{ok:false}]},false],
    [200,{success:true},false], [503,{success:true},false],
    [202,{success:true,durableAccepted:true,receipts:[]},false],
    [202,{success:true,durableAccepted:true,receipts:['id']},true],
    [200,{success:true,results:[{ok:true}]},true],
  ])('validates acknowledgement %s %j', (status,body,wanted)=>expect(mirrorDeliveryAcknowledged(status as number,body)).toBe(wanted));
  it('encrypts on disk, survives restart and consumes only after ACK',async()=>{
    const root=await fixture();
    await new MirrorDeliveryOutbox(root,'secret').enqueue({message:{text:'private-customer-text'}});
    const bytes=await readFile(path.join(root,(await readdir(root))[0]));
    expect(bytes.toString()).not.toContain('private-customer-text');
    const restarted=new MirrorDeliveryOutbox(root,'secret');
    expect(await restarted.drain(ack)).toEqual({delivered:1,pending:0,quarantined:0});
    expect(await readdir(root)).toEqual([]);
  });
  it('retains partial HTTP 200 failures and retries with the SAME delivery id',async()=>{
    const root=await fixture(); let now=1000; const seen:string[]=[];
    const box=new MirrorDeliveryOutbox(root,'secret',()=>now);
    await box.enqueue({message:{text:'test'}});
    await box.drain(async payload=>{seen.push(String(payload.deliveryId));return Response.json({success:true,results:[{ok:false}]});});
    expect((await readdir(root)).length).toBe(1);
    expect((await box.drain(ack)).pending).toBe(1);
    now+=3000;
    await new MirrorDeliveryOutbox(root,'secret',()=>now).drain(async payload=>{seen.push(String(payload.deliveryId));return ack();});
    expect(seen[0]).toBe(seen[1]); expect(await readdir(root)).toEqual([]);
  });
  it('retains an ambiguous timeout after remote commit; subsequent ACK safely consumes it',async()=>{
    const root=await fixture();let now=1000;const box=new MirrorDeliveryOutbox(root,'secret',()=>now);
    await box.enqueue({contact:{name:'fixture'}});
    expect((await box.drain(async()=>{throw new Error('timeout');})).pending).toBe(1);
    now+=3000;expect((await box.drain(ack)).delivered).toBe(1);
  });
  it('does not delete corrupted or wrong-key entries',async()=>{
    const root=await fixture();const box=new MirrorDeliveryOutbox(root,'secret');
    await box.enqueue({message:{text:'fixture'}});
    expect((await new MirrorDeliveryOutbox(root,'wrong').drain(ack)).quarantined).toBe(1);
    const file=path.join(root,(await readdir(root))[0]);await writeFile(file,'corrupted');
    expect((await box.drain(ack)).quarantined).toBe(1);expect((await readdir(root)).length).toBe(1);
  });
  it('does not run overlapping drains',async()=>{
    const root=await fixture();const box=new MirrorDeliveryOutbox(root,'secret');await box.enqueue({message:{}});
    let release:()=>void=()=>{}; const gate=new Promise<void>(r=>{release=r;});let calls=0;
    const first=box.drain(async()=>{calls++;await gate;return ack();});
    const second=await box.drain(ack);expect(second.delivered).toBe(0);release();await first;expect(calls).toBe(1);
  });
});
