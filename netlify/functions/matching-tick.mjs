const {runMatchingTick}=await import(new URL('../../scripts/serverless/matching.mjs',import.meta.url).href)
export default async()=>new Response(JSON.stringify(await runMatchingTick(process.env)),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}})
export const config={schedule:'* * * * *'}
