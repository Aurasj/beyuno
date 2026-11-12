import {readFile,mkdir,writeFile,realpath,lstat} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve,dirname} from 'node:path'
import {pathToFileURL} from 'node:url'
const sourceRoot=new URL('../../',import.meta.url)
export async function prepareDiagnostic(destination){
 const parent=await realpath(dirname(destination)),s=await lstat(parent)
 if(parent!==dirname(destination)||s.uid!==process.getuid()||(s.mode&0o777)!==0o700)throw Error('PRIVATE_PARENT_REQUIRED')
 await mkdir(destination,{mode:0o700}) // Never replace an approved bundle.
 const paths=['scripts/login-diagnostic/probe.mjs','scripts/login-diagnostic/identity.mjs','scripts/login-diagnostic/README.md','scripts/login-diagnostic/cloud-preflight.sql','scripts/login-diagnostic/netlify-probe.mjs','scripts/serverless/postgres.mjs','netlify/certs/supabase-prod-ca.pem']
 const files={}
 for(const path of paths){const bytes=await readFile(new URL(path,sourceRoot));await mkdir(dirname(destination+'/'+path),{recursive:true,mode:0o700});await writeFile(destination+'/'+path,bytes,{mode:0o600,flag:'wx'});files[path]=createHash('sha256').update(bytes).digest('hex')}
 // Only a module resolution anchor: no credentials or application dependency dump.
 const generated={
  'package.json':'{"private":true,"type":"module","dependencies":{"pg":"8.23.1"}}\n',
  'functions/beyuno-login-probe.mjs':"const {createDraftProbe}=await import(new URL('../scripts/login-diagnostic/netlify-probe.mjs',import.meta.url).href)\nconst handler=createDraftProbe()\nexport default (req,context)=>handler(req,context,process.env)\n",
  'public/index.html':'<!doctype html><title>Beyuno diagnostic draft</title><p>Restricted read-only diagnostic draft.</p>\n',
  'netlify.toml':'[build]\n  publish="public"\n[build.environment]\n  NODE_VERSION="24"\n[functions]\n  directory="functions"\n  node_bundler="nft"\n  external_node_modules=["pg"]\n  included_files=["scripts/login-diagnostic/*.mjs","scripts/serverless/postgres.mjs","netlify/certs/supabase-prod-ca.pem","package.json"]\n',
 }
 for(const [path,text]of Object.entries(generated)){await mkdir(dirname(destination+'/'+path),{recursive:true,mode:0o700});await writeFile(destination+'/'+path,text,{mode:0o600,flag:'wx'});files[path]=createHash('sha256').update(text).digest('hex')}
 const manifest=JSON.stringify({kind:'beyuno-login-diagnostic-v2',files},null,2)+'\n';await writeFile(destination+'/manifest.json',manifest,{mode:0o600,flag:'wx'})
 return {directory:destination,manifest_sha256:createHash('sha256').update(manifest).digest('hex'),old_bundle_recovered:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{const dest=resolve(process.argv[2]??'');if(process.argv.length!==3)throw Error();console.log(JSON.stringify(await prepareDiagnostic(dest)))}catch{console.error('DIAGNOSTIC_PREPARATION_FAILED');process.exitCode=1}
}
