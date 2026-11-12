// Minute fallback and 18:00-18:30 reminder driver; no SQL/provider work in cron.
export default async()=>{
 const env=process.env
 if(env.BEYUNO_PUSH_ENABLED!=='owner-approved')return Response.json({status:'disabled',external_notifications:'not_dispatched'})
 const token=env.BEYUNO_PUSH_TRIGGER_TOKEN
 if(!/^[a-f0-9]{64}$/.test(token??''))return Response.json({status:'unconfirmed'})
 try{
  const r=await fetch('https://beyuno.example.invalid/.netlify/functions/push-event',{method:'POST',headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(5000)})
  const accepted=r.status===202;await r.body?.cancel()
  return Response.json({status:accepted?'background_accepted':'unconfirmed',external_notifications:'not_observed'})
 }catch{return Response.json({status:'unconfirmed',action:'inspect_delivery_state_no_automatic_replay'})}
}
export const config={schedule:'* * * * *'}
