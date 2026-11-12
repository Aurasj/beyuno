import {runIngress} from '../runtime.mjs'
const names=['BEYUNO_INGRESS_ENABLED','BEYUNO_INGRESS_DB_HOST','BEYUNO_INGRESS_DB_USER','BEYUNO_INGRESS_DB_PASSWORD',
  'BEYUNO_INGRESS_DB_CONNECTION_MODE','BEYUNO_INGRESS_DB_PORT','BEYUNO_INGRESS_DB_CA_FILE','BEYUNO_INGRESS_STORAGE_SECRET_KEY','BEYUNO_INGRESS_KEK','BEYUNO_INGRESS_PUBLISHABLE_KEY']
export default req=>runIngress(req,globalThis.Netlify?.env?{...process.env,...Object.fromEntries(names.map(k=>[k,globalThis.Netlify.env.get(k)]))}:process.env)
// Not in Netlify's configured function directory. No deployment/activation here.
export const config={path:['/api/private-photo/ingress/reserve','/api/private-photo/ingress/:id','/api/private-photo/ingress/:id/*'],
  rateLimit:{action:'rate_limit',aggregateBy:['ip','domain'],windowSize:60,windowLimit:30}}
