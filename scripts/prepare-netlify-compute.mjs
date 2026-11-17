// Local packaging only; no credentials, provider calls or activation.
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {buildEdgeCandidate} from './supabase-edge/build.mjs'
import {buildPhotoCandidate} from './supabase-edge/build-photos.mjs'
export async function prepareNetlifyCompute(output=resolve('netlify/compute')){
 const temp=await mkdtemp(join(tmpdir(),'beyuno-compute-'))
 try{
  const edge=await buildEdgeCandidate(join(temp,'edge'),{expectedLedger:69})
  const photo=await buildPhotoCandidate(join(temp,'photo'))
  await mkdir(output,{recursive:true})
  await writeFile(join(output,'beyuno-solver.mjs'),await readFile(join(edge.root,'netlify/functions/beyuno-solver.mjs')))
  // Remove the formerly generated US Lambda artifact from reused workspaces.
  await rm(join(output,'beyuno-photo-process.mjs'),{force:true})
  const server=join(output,'..','server');await mkdir(server,{recursive:true})
  await writeFile(join(server,'index.mjs'),await readFile(join(photo.root,'netlify/server/index.mjs')))
  return {functions:['beyuno-solver'],server:{path:'/_beyuno-photo-compute',region:'fra',size:'small',dispatch:'compiled_disabled'},edgeLedger:69,edgeDispatch:'compiled_disabled',photoDispatch:'compiled_disabled',solverComputeVersion:JSON.parse(await readFile(join(edge.root,'manifest.json'))).computeVersion,photoComputeVersion:photo.version}
 }finally{await rm(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
 prepareNetlifyCompute().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('NETLIFY_COMPUTE_PREPARATION_FAILED');process.exitCode=1})
