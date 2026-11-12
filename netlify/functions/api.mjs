// Keep file-URL-relative workers external to entry-point transformation.
const {routeApi}=await import(new URL('../../scripts/serverless/api.mjs',import.meta.url).href)
export default req=>routeApi(req,process.env)
export const config={path:'/api/*',rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:30}}
