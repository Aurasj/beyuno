const {runPrivacyRequest}=await import(new URL('../../scripts/serverless/privacy.mjs',import.meta.url).href)
export default async req=>{
 const response=await runPrivacyRequest(req,process.env)
 // Background HTTP 202 is invocation acceptance, not deletion confirmation.
 if(response.status!==403&&response.status!==400)console.info(JSON.stringify({component:'privacy_request',...await response.clone().json()}))
 return response
}
export const config={background:true,rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:10}}
