// Credential-free solver packaging only. Photo decode/normalize runs inside Supabase Edge WASM.
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {buildEdgeCandidate} from './supabase-edge/build.mjs'
export async function prepareNetlifyCompute(output=resolve('netlify/compute')){
 const temp=await mkdtemp(join(tmpdir(),'beyuno-compute-'))
 try{
  const edge=await buildEdgeCandidate(join(temp,'edge'),{expectedLedger:69})
  await mkdir(output,{recursive:true})
  await writeFile(join(output,'beyuno-solver.mjs'),await readFile(join(edge.root,'netlify/functions/beyuno-solver.mjs')))
  await rm(join(output,'beyuno-photo-process.mjs'),{force:true})
  await rm(join(output,'beyuno-photo-compute.mjs'),{force:true})
  return {functions:['beyuno-solver'],edgeLedger:69,edgeDispatch:'compiled_disabled',photoProcessor:'supabase-edge-wasm',photoDispatch:'compiled_disabled'}
 }finally{await rm(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
 prepareNetlifyCompute().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('NETLIFY_COMPUTE_PREPARATION_FAILED');process.exitCode=1})
