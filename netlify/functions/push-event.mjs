// Supabase post-commit webhook / owner-only entry. No browser notification API.
import {timingSafeEqual} from 'node:crypto'
const {runPushBatch}=await import(new URL('../../scripts/serverless/push.mjs',import.meta.url).href)
export default async req=>{
 const token=process.env.BEYUNO_PUSH_TRIGGER_TOKEN,provided=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
 if(process.env.BEYUNO_PUSH_ENABLED!=='owner-approved'||req.method!=='POST'||req.headers.has('origin')||!/^[a-f0-9]{64}$/.test(token??'')||!provided||!timingSafeEqual(Buffer.from(token),Buffer.from(provided)))return new Response('{"code":"PUSH_DENIED"}',{status:403,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
 // Event bodies are never trusted, parsed or logged. Only SQL-created intents
 // can be selected, under current per-recipient/session eligibility checks.
 const result=await runPushBatch(process.env)
 // Background response bodies are discarded by Netlify. Record only the fixed,
 // sanitized outcome so operators can distinguish acceptance from uncertainty.
 console.info(JSON.stringify({component:'push_batch',...result}))
 return new Response(JSON.stringify(result),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
}
export const config={background:true,rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:120}}
