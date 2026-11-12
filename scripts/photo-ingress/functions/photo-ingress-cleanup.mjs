import {runIngress} from '../runtime.mjs'
export default req=>runIngress(req,process.env,{operator:true})
// UTC every minute, one reservation/two ciphertexts per invocation. No queue drain.
// Remains inactive until a separately approved function-directory deployment.
export const config={schedule:'* * * * *'}
