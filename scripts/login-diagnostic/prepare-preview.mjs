import {readFile,mkdir,writeFile,lstat,realpath} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {dirname,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {previewSpecs} from './preview-connectivity.mjs'
const sourceRoot=new URL('../../',import.meta.url)
const original=new URL('.local/beta-readiness/login-diagnostic-reviewed-20261104/',sourceRoot)
export const originalPin='0531c179b0682e3be5763c3ef49e22a8c1b011eb7da150d19ba1740381019bf0'
const hash=b=>createHash('sha256').update(b).digest('hex')
export async function prepareConnectivityPreviews(destination){
 const parent=dirname(destination),s=await lstat(parent)
 if(await realpath(parent)!==parent||s.uid!==process.getuid()||(s.mode&0o777)!==0o700)throw Error('PRIVATE_PARENT_REQUIRED')
 const manifestBytes=await readFile(new URL('manifest.json',original));if(hash(manifestBytes)!==originalPin)throw Error('ORIGINAL_MANIFEST_REJECTED')
 const originalManifest=JSON.parse(manifestBytes)
 for(const [p,h]of Object.entries(originalManifest.files))if(hash(await readFile(new URL(p,original)))!==h)throw Error('ORIGINAL_SOURCE_REJECTED')
 await mkdir(destination,{mode:0o700}) // Exclusive: no approved bundle can be replaced.
 const bundles={}
 for(const [login,spec]of Object.entries(previewSpecs)){
  const root=destination+'/'+spec.name,files={};await mkdir(root,{mode:0o700})
  const put=async(p,bytes)=>{await mkdir(dirname(root+'/'+p),{recursive:true,mode:0o700});await writeFile(root+'/'+p,bytes,{mode:0o600,flag:'wx'});files[p]=hash(bytes)}
  for(const p of ['scripts/login-diagnostic/probe.mjs','scripts/login-diagnostic/identity.mjs','scripts/serverless/postgres.mjs','netlify/certs/supabase-prod-ca.pem'])await put(p,await readFile(new URL(p,original)))
  await put('scripts/login-diagnostic/preview-connectivity.mjs',await readFile(new URL('scripts/login-diagnostic/preview-connectivity.mjs',sourceRoot)))
  await put('package.json','{"private":true,"type":"module","dependencies":{"pg":"8.23.1"}}\n')
  await put('functions/beyuno-db-'+spec.name+'-probe.mjs',"const {createConnectivityProbe}=await import(new URL('../scripts/login-diagnostic/preview-connectivity.mjs',import.meta.url).href)\nconst handler=createConnectivityProbe('"+login+"')\nexport default (req,context)=>handler(req,context,process.env)\n")
  await put('public/index.html','<!doctype html><meta name="viewport" content="width=device-width"><title>Beyuno disabled connectivity draft</title><p>Read-only connectivity diagnostic. No application features enabled.</p>\n')
  await put('netlify.toml','[build]\n publish="public"\n[build.environment]\n NODE_VERSION="24"\n[functions]\n directory="functions"\n node_bundler="nft"\n external_node_modules=["pg"]\n included_files=["scripts/login-diagnostic/*.mjs","scripts/serverless/postgres.mjs","netlify/certs/supabase-prod-ca.pem","package.json"]\n[[headers]]\n for="/*"\n [headers.values]\n Cache-Control="no-store"\n Content-Security-Policy="default-src \'none\'; base-uri \'none\'; frame-ancestors \'none\'"\n X-Content-Type-Options="nosniff"\n Referrer-Policy="no-referrer"\n X-Robots-Tag="noindex, nofollow"\n')
  const manifest=JSON.stringify({kind:'beyuno-disabled-connectivity-v1',login,source_login_manifest:originalPin,files},null,2)+'\n'
  await writeFile(root+'/manifest.json',manifest,{mode:0o600,flag:'wx'});bundles[spec.name]=hash(manifest)
 }
 const manifest=JSON.stringify({kind:'beyuno-disabled-connectivity-set-v1',site:'00000000-0000-4000-8000-000000000018',bundles},null,2)+'\n'
 await writeFile(destination+'/manifest.json',manifest,{mode:0o600,flag:'wx'})
 return {directory:destination,manifest_sha256:hash(manifest),bundles,secrets_written:false,deployment:'not_reached'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{if(process.argv.length!==3)throw Error();console.log(JSON.stringify(await prepareConnectivityPreviews(resolve(process.argv[2]))))}
 catch{console.error('CONNECTIVITY_PREPARATION_FAILED');process.exitCode=1}
}
