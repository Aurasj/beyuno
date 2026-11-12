// Copied into a reviewed candidate beside its existing owner-probe.mjs.
// No implicit requests, controls generation, provider CLI or deployment.
import {lstat,realpath,open,constants,readFile} from 'node:fs/promises'
import {dirname,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {checkHttpOnce,validStage} from './connectivity-http.mjs'
export async function runSessionCheck(stage,pin,{owner,request,env=process.env}={}){
 if(!validStage(stage)||!owner)throw Error('MATCHING_SESSION_LOCAL_GATE_FAILED')
 await owner.verify(pin)
 const path=owner.sessionPath,parent=dirname(path)
 const p=await lstat(parent)
 if(await realpath(parent)!==parent||!p.isDirectory()||p.isSymbolicLink()||p.uid!==process.getuid()||(p.mode&0o777)!==0o700)throw Error('MATCHING_SESSION_LOCAL_GATE_FAILED')
 // Restoration verification remains possible after the nonce expires, with no
 // nonce or database credential access. It is a separate accepted deployment.
 const session=stage.startsWith('restored_')?undefined:await owner.privateSession(path)
 const attemptPath=s=>s==='authenticated_readiness'?path+'.attempt.json':path+'.'+s+'.attempt.json'
 if(stage==='authenticated_readiness')for(const prerequisite of ['health','unauthenticated_readiness','disabled_dispatch']){
  const f=attemptPath(prerequisite),s=await lstat(f)
  if(await realpath(f)!==f||!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.uid!==process.getuid()||(s.mode&0o777)!==0o600||s.size>4096)throw Error('MATCHING_PREREQUISITE_REJECTED')
  const receipt=JSON.parse(await readFile(f,'utf8'))
  if(receipt.stage!==prerequisite||receipt.project!==owner.project||receipt.result?.verified!==true||receipt.expiresAt!==session.expiresAt)throw Error('MATCHING_PREREQUISITE_REJECTED')
 }
 let handle
 const startedAt=Date.now(),receipt={project:owner.project,stage,startedAt,...(session?{expiresAt:session.expiresAt}:{}),requestCount:1}
 try{
  const result=await checkHttpOnce(stage,{request,env,...(stage==='authenticated_readiness'?{token:session.token}:{}),record:async()=>{
   handle=await open(attemptPath(stage),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
   await handle.writeFile(JSON.stringify({...receipt,status:'pending'})+'\n');await handle.sync()
  }})
  const bytes=Buffer.from(JSON.stringify({...receipt,result})+'\n')
  await handle.write(bytes,0,bytes.length,0);await handle.truncate(bytes.length);await handle.sync()
  return result
 }finally{await handle?.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const [approval,pin,stage,...extra]=process.argv.slice(2)
  if(approval!=='--owner-approved-one-check'||extra.length)throw Error()
  const owner=await import('./owner-probe.mjs')
  const result=await runSessionCheck(stage,pin,{owner})
  console.log(JSON.stringify(result));if(!result.verified)process.exitCode=1
 }catch{console.log(JSON.stringify({code:'MATCHING_SESSION_LOCAL_GATE_FAILED',request:'not_dispatched_or_receipt_unconfirmed',retry:false}));process.exitCode=1}
}
