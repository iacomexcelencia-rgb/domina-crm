import {describe,it,expect} from 'vitest';
import {suppressBaseInviteOnReply} from './base-outreach';
const input={accountId:'871ea986-9d9b-4d7b-a0f8-da44687a1de3',whatsappConfigId:'f1f4d673-9485-4cae-bab6-852ded669c11',contactId:'contact',conversationId:'conversation'};
function fake(results:Array<{data?:unknown;error?:unknown}>){
 const calls:any[]=[];
 const db={from(table:string){const call:any={table,filters:[]};calls.push(call);const q:any={
  select(value:string){call.select=value;return q;},
  update(value:any){call.update=value;return q;},
  eq(key:string,value:any){call.filters.push(['eq',key,value]);return q;},
  in(key:string,value:any){call.filters.push(['in',key,value]);return q;},
  then(ok:any,bad:any){return Promise.resolve(results.shift()||{data:[],error:null}).then(ok,bad);},
 };return q;}};
 return {db:db as any,calls};
}
describe('cold base invitations when a contact replies',()=>{
 it('does not touch another account or channel',async()=>{
  const {db,calls}=fake([]);
  await suppressBaseInviteOnReply(db,{...input,accountId:'other'});
  await suppressBaseInviteOnReply(db,{...input,whatsappConfigId:'other'});
  expect(calls).toHaveLength(0);
 });
 it('does not alter the conversation when no cold invitation exists',async()=>{
  const {db,calls}=fake([{data:[]}]);await suppressBaseInviteOnReply(db,input);
  expect(calls).toHaveLength(1);expect(calls[0].update).toBeUndefined();
 });
 it('skips pending base invitations without touching AI, reminders or other campaigns',async()=>{
  const {db,calls}=fake([{data:[{id:'r1',status:'pending'}]},{data:null},{data:[]}]);
  await suppressBaseInviteOnReply(db,input);
  const changes=calls.filter(c=>c.update);expect(changes).toHaveLength(1);
  expect(changes[0].table).toBe('scheduled_mirror_recipients');
  expect(changes[0].update.status).toBe('skipped');
  expect(changes[0].filters).toContainEqual(['eq','batch_id','e616aae9-d08c-4762-a5b3-7041f9adbe2a']);
  expect(changes[0].filters).toContainEqual(['eq','status','pending']);
 });
 it('cancels only unclaimed outbound jobs belonging to this conversation',async()=>{
  const {db,calls}=fake([{data:[{id:'r1',status:'queued',outbound_job_id:'j1'}]},{data:[{id:'j1',message_id:'m1'}]},{data:null},{data:null},{data:[]}]);
  await suppressBaseInviteOnReply(db,input);
  const job=calls.find(c=>c.table==='mirror_outbound_jobs');
  expect(job.filters).toContainEqual(['eq','status','queued']);
  expect(job.filters).toContainEqual(['eq','conversation_id','conversation']);
  expect(job.filters).toContainEqual(['eq','account_id',input.accountId]);
  expect(job.filters).toContainEqual(['in','id',['j1']]);
  expect(calls.find(c=>c.table==='messages').filters).toContainEqual(['in','id',['m1']]);
 });
 it('does not mark a processing or already sent message as cancelled',async()=>{
  const {db,calls}=fake([{data:[{id:'r1',status:'queued',outbound_job_id:'j1'}]},{data:[]},{data:[]}]);
  await suppressBaseInviteOnReply(db,input);
  expect(calls.some(c=>c.table==='messages')).toBe(false);
  expect(calls.filter(c=>c.table==='scheduled_mirror_recipients'&&c.update)).toHaveLength(0);
 });
 it('rechecks a pending item that became queued during the first update',async()=>{
  const {db,calls}=fake([{data:[{id:'r1',status:'pending'}]},{data:null},{data:[{id:'r1',status:'queued',outbound_job_id:'j1'}]},{data:[{id:'j1',message_id:'m1'}]},{data:null},{data:null}]);
  await suppressBaseInviteOnReply(db,input);
  expect(calls.some(c=>c.table==='mirror_outbound_jobs'&&c.update)).toBe(true);
 });
 it('reports database errors to the caller without inventing completion',async()=>{
  const {db}=fake([{error:new Error('offline')}]);
  await expect(suppressBaseInviteOnReply(db,input)).rejects.toThrow('offline');
 });
});
