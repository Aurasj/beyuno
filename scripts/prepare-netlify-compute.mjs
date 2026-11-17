// Build the isolated Netlify compute candidate. No DB credentials or private keys are included.
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {buildEdgeCandidate} from './supabase-edge/build.mjs'
import {buildPhotoCandidate} from './supabase-edge/build-photos.mjs'

export async function prepareNetlifyCompute(output=resolve('netlify/compute'),{environment=process.env}={}){
 const temp=await mkdtemp(join(tmpdir(),'beyuno-compute-'))
 const active=environment.BEYUNO_SOLVER_COMPUTE_ENABLED==='owner-approved'
 try{
  const edge=await buildEdgeCandidate(join(temp,'edge'),{
   expectedLedger:70,
   mode:active?'active':'disabled',
   activationReview:active?'separate-owner-approved-activation':undefined,
  })
  const photo=await buildPhotoCandidate(join(temp,'photo'))
  await mkdir(output,{recursive:true})
  for(const [name,root]of [['beyuno-solver',edge.root],['beyuno-photo-process',photo.root]])
   await writeFile(join(output,name+'.mjs'),await readFile(join(root,'netlify/functions',name+'.mjs')))
  return {
   functions:['beyuno-solver','beyuno-photo-process'],
   edgeLedger:70,
   edgeDispatch:active?'compiled_active':'compiled_disabled',
   photoDispatch:'compiled_disabled',
   solverComputeVersion:JSON.parse(await readFile(join(edge.root,'manifest.json'))).computeVersion,
   photoComputeVersion:photo.version,
  }
 }finally{await rm(temp,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
 prepareNetlifyCompute().then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('NETLIFY_COMPUTE_PREPARATION_FAILED');process.exitCode=1})
