import {pathToFileURL} from 'node:url'
import {RestrictedPool as Pool} from '../serverless/postgres.mjs'
import ledger from './ledger.json' with {type:'json'}
import {filename,version,sha256} from './candidate.mjs'
import {ingressConfig} from './runtime.mjs'
import {createIngressDatabase} from './database.mjs'
import {approvedBackendLedgers} from '../serverless/ledger.mjs'
export async function inspectIngress(args,env,{PoolClass=Pool,configure=ingressConfig}={}){
  if(args.length<1||args.length>2||args[0]!=='--inspect'||(args[1]&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(args[1])))throw Error('INGRESS_INSPECTION_REQUIRED')
  const config=await configure(env,true),pool=new PoolClass(config.db)
  try{
    const db=createIngressDatabase(pool,{operator:true,ledger:[...ledger,[version,filename.slice(15,-4),sha256]],sourceHash:sha256,approvedPrefixes:approvedBackendLedgers()})
    await db.check();return args[1]?await db.inspect(args[1]):await db.summary()
  }finally{await pool.end()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  inspectIngress(process.argv.slice(2),process.env).then(v=>console.log(JSON.stringify(v))).catch(()=>{
    console.error(JSON.stringify({code:'INGRESS_INSPECTION_UNCONFIRMED'}));process.exitCode=1
  })
}
