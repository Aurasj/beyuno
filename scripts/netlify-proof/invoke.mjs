// Execute an official packaged v2 bootstrap locally, without AWS/Netlify access.
// The small streaming shim is NOT an emulation of gateway limits or AWS resource
// isolation. Metrics report the local Node process, not a Netlify measurement.
import {Writable} from 'node:stream'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createRequire,syncBuiltinESMExports} from 'node:module'
import {readFileSync} from 'node:fs'
if(process.env.BEYUNO_NETLIFY_PROOF!=='local-only'||process.env.NETLIFY||process.env.AWS_LAMBDA_FUNCTION_NAME)throw Error('local_proof_required')
globalThis.fetch=()=>{throw Error('network_forbidden_in_proof')}
const cp=createRequire(import.meta.url)('node:child_process'),spawn=cp.spawn,children=new Set()
let peakChild=0,peakSum=0,spawns=0
cp.spawn=(...args)=>{const child=spawn(...args);spawns++;if(child.pid)children.add(child.pid);child.once('close',()=>children.delete(child.pid));return child}
syncBuiltinESMExports()
const rss=pid=>{try{return Number(readFileSync(`/proc/${pid}/status`,'utf8').match(/^VmRSS:\s+(\d+)/m)?.[1]??0)*1024}catch{return 0}}
const sample=()=>{const values=[...children].map(rss);peakChild=Math.max(peakChild,0,...values);peakSum=Math.max(peakSum,rss(process.pid)+values.reduce((a,b)=>a+b,0))}
const sampler=setInterval(sample,5);sampler.unref()
globalThis.awslambda={
  HttpResponseStream:{from(stream,metadata){stream.metadata=metadata;return stream}},
  streamifyResponse:fn=>async(event,context)=>{
    const chunks=[],stream=new Writable({write(chunk,_encoding,done){chunks.push(Buffer.from(chunk));done()}})
    await fn(event,stream,context)
    return {status:stream.metadata?.statusCode,body:Buffer.concat(chunks).toString('utf8')}
  },
}
const [directory,inputPath]=process.argv.slice(2)
const input=JSON.parse(await readFile(inputPath,'utf8'))
const module=await import(pathToFileURL(resolve(directory,'___netlify-entry-point.mjs')).href)
if(input.simulateHosted==='netlify')process.env.NETLIFY='true'
if(input.simulateHosted==='lambda')process.env.AWS_LAMBDA_FUNCTION_NAME='fake-deployed'
const results=[]
for(const item of input.sequence??[input]){
  const result=await module.handler({rawUrl:'http://127.0.0.1/proof',path:'/proof',httpMethod:'POST',
    headers:{'content-type':item.kind==='photo'?'application/octet-stream':'application/json'},
    body:item.kind==='photo'?item.base64:JSON.stringify({size:item.size}),isBase64Encoded:item.kind==='photo'},
   {awsRequestId:'local-proof',getRemainingTimeInMillis:()=>60000})
  results.push({status:result.status,result:JSON.parse(result.body)})
}
sample();clearInterval(sampler)
process.stdout.write(JSON.stringify({results,runtime:process.version,platform:process.platform,arch:process.arch,
  child_processes:spawns,sampled_peak_child_rss_bytes:peakChild,sampled_peak_summed_rss_bytes:peakSum,
  sampling_ms:5,memory_scope:'sampled RSS including shared-page double counting; not a cgroup peak'}))
