const {runIngress}=await import(new URL('../../scripts/photo-ingress/runtime.mjs',import.meta.url).href)
export default req=>runIngress(req,process.env,{operator:true})
export const config={schedule:'* * * * *'}
