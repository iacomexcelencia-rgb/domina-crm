import type {SupabaseClient} from '@supabase/supabase-js';

const ACCOUNT='871ea986-9d9b-4d7b-a0f8-da44687a1de3';
const CHANNEL='f1f4d673-9485-4cae-bab6-852ded669c11';
const BASE_BATCH='e616aae9-d08c-4762-a5b3-7041f9adbe2a';
const CANCEL_REASON='base_invite_superseded_by_customer_reply';

/** An inbound contact belongs in its conversation, never back in the cold invite queue. */
export async function suppressBaseInviteOnReply(db:SupabaseClient,input:{
 accountId:string;whatsappConfigId:string|null;contactId:string;conversationId:string;
}):Promise<void>{
 if(input.accountId!==ACCOUNT||input.whatsappConfigId!==CHANNEL)return;
 const now=new Date().toISOString();
 // CAS protects items already claimed. Re-read once to catch a pending->queued race.
 for(let pass=0;pass<2;pass++){
  const {data:rows,error}=await db.from('scheduled_mirror_recipients')
   .select('id,status,outbound_job_id').eq('account_id',ACCOUNT).eq('batch_id',BASE_BATCH)
   .eq('contact_id',input.contactId).in('status',['pending','queued']);
  if(error)throw error;
  if(!rows?.length)return;
  const pending=rows.filter(r=>r.status==='pending').map(r=>r.id);
  if(pending.length){
   const {error:e}=await db.from('scheduled_mirror_recipients').update({
    status:'skipped',reason:'Resposta recebida: continuar o atendimento, sem novo convite da base',completed_at:now,
   }).eq('account_id',ACCOUNT).eq('batch_id',BASE_BATCH).eq('contact_id',input.contactId)
    .in('id',pending).eq('status','pending');
   if(e)throw e;
  }
  const jobs=rows.filter(r=>r.status==='queued'&&r.outbound_job_id).map(r=>r.outbound_job_id);
  if(!jobs.length)continue;
  // Never retry or recall a packet already processing/sent. Cancel only unclaimed work.
  const {data:cancelled,error:ce}=await db.from('mirror_outbound_jobs').update({
   status:'failed',last_error:CANCEL_REASON,completed_at:now,
  }).eq('account_id',ACCOUNT).eq('whatsapp_config_id',CHANNEL).eq('contact_id',input.contactId)
   .eq('conversation_id',input.conversationId).in('id',jobs).eq('status','queued').select('id,message_id');
  if(ce)throw ce;
  if(!cancelled?.length)continue;
  const {error:me}=await db.from('messages').update({status:'failed'})
   .eq('conversation_id',input.conversationId).in('id',cancelled.map(j=>j.message_id));
  if(me)throw me;
  const {error:re}=await db.from('scheduled_mirror_recipients').update({
   status:'skipped',reason:'Convite da base cancelado antes do envio: cliente já respondeu',completed_at:now,
  }).eq('account_id',ACCOUNT).eq('batch_id',BASE_BATCH).eq('contact_id',input.contactId)
   .in('outbound_job_id',cancelled.map(j=>j.id)).in('status',['queued','failed']);
  if(re)throw re;
 }
}
