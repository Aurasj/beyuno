// Backend interface only. No configured provider, credentials, scheduler or
// automatic network send. The provider MUST deduplicate on the durable job ID.
export async function deliverSafetyEmails({claim,finish,provider}){
 if(typeof claim!=='function'||typeof finish!=='function'||typeof provider?.send!=='function')throw Error('email_backend_not_configured')
 const jobs=await claim(),uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
 if(!Array.isArray(jobs)||jobs.length>10||jobs.some(j=>!j||!uuid.test(j.id)||!uuid.test(j.token)||typeof j.to!=='string'||!j.to.length||j.to.length>320||/[\r\n]/.test(j.to)||j.template!=='account_update'||j.path!=='/app/safety')||new Set(jobs.map(j=>j.id.toLowerCase())).size!==jobs.length)throw Error('invalid_private_delivery_batch')
 let delivered=0,failed=0,unconfirmed=0
 for(const job of jobs){
  let sent=false
  try{
   await provider.send({to:job.to,idempotencyKey:job.id,subject:'An update to your Beyuno account',
    text:'There is a community safety update for your account. Sign in and open Safety and support to review it or send an appeal.'})
   sent=true
  }catch(error){
   // A timed-out request may already have been accepted. Keep its SQL lease and
   // stop the batch; provider job-ID deduplication is still mandatory on recovery.
   if(error?.deliveryUncertain===true){unconfirmed++;break}
   /* Never print provider errors, recipients or private job fields. */
  }
  try{await finish(job.id,job.token,sent);if(sent)delivered++;else failed++}catch{unconfirmed++;break}
 }
 return {claimed:jobs.length,delivered,failed,unconfirmed}
}
