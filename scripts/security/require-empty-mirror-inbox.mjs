import { createClient } from '@supabase/supabase-js';
const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const {count,error}=await db.from('mirror_inbound_events').select('id',{head:true,count:'exact'}).in('status',['pending','processing']);
if(error||count!==0){console.error('Probe blocked: queue is not confirmed empty');process.exitCode=1;}
else console.log('Probe guard: pending/processing = 0; no customer events to process');
