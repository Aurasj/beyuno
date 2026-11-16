// Local matching-only packaging; no credentials, provider calls or shared build
// changes. Current Cloud remains exact63 even when local64 is later recognized.
import {build} from 'esbuild'
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const sha=b=>createHash('sha256').update(b).digest('hex')
const parent='.local/beta-readiness/backend63-legal-closeout-20261111'
export async function prepareMatchingTls(output){
 const root=resolve(output);try{await lstat(root);throw Error('MATCHING_TLS_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const parentBytes=await readFile(parent+'/manifest.json');if(sha(parentBytes)!=='169466ff5b0c84fd0a55455fd4e2d5102340cb7e324cbc8019056c031c3e1878')throw Error('MATCHING_TLS_PARENT_CHANGED')
 const parentManifest=JSON.parse(parentBytes);for(const[p,h]of Object.entries(parentManifest.hashes))if(sha(await readFile(parent+'/'+p))!==h)throw Error('MATCHING_TLS_PARENT_ARTIFACT_CHANGED')
 const source=await build({entryPoints:['scripts/supabase-edge/handlers.mjs'],bundle:true,format:'esm',platform:'node',target:'es2022',write:false,metafile:true,treeShaking:true,external:['node:*','pg','web-push'],plugins:[{name:'edge-boundary',setup(b){b.onResolve({filter:/^node:(child_process|fs\/promises)$/},a=>({path:a.path,namespace:'denied'}));b.onLoad({filter:/.*/,namespace:'denied'},a=>({contents:a.path==='node:child_process'?"export function spawn(){throw Error('EDGE_SUBPROCESS_UNSUPPORTED')}":"export async function readFile(){throw Error('EDGE_RUNTIME_FILES_UNSUPPORTED')} export async function readdir(){throw Error('EDGE_RUNTIME_FILES_UNSUPPORTED')}",loader:'js'}))}}]})
 const handlers="import {Buffer} from 'node:buffer';import process from 'node:process';\n"+source.outputFiles[0].text
 if(/from ["']node:(?:child_process|fs)/.test(handlers))throw Error('MATCHING_TLS_UNSUPPORTED_IMPORT')
 const hashes={},sourceHashes={};await mkdir(root,{recursive:true,mode:0o700})
 const put=async(p,bytes)=>{await writeFile(join(root,p),bytes,{mode:0o600,flag:'wx'});hashes[p]=sha(bytes)}
 for(const mode of ['disabled','readiness']){
  const original=JSON.parse(await readFile(parent+'/requests/'+mode+'/beyuno-matching.json'))
  if(original.project_id!=='exampleprojectrefabc'||original.name!=='beyuno-matching'||original.verify_jwt!==false)throw Error('MATCHING_TLS_SCOPE_REJECTED')
  const entry=original.files.find(f=>f.name===original.entrypoint_path)
  if(!entry?.content.includes('expectedLedger:63')||!entry.content.includes('dispatchAllowed:false')||!entry.content.includes('managedDispatchAllowed:false')||!entry.content.includes('readinessAllowed:'+(mode==='readiness')))throw Error('MATCHING_TLS_FUSE_CHANGED')
  const target=original.files.find(f=>f.name==='_shared/handlers.js');if(!target)throw Error('MATCHING_TLS_HANDLER_MISSING');target.content=handlers
  await put(mode+'-request.json',JSON.stringify(original)+'\n')
 }
 await put('connectivity-http.mjs',await readFile('scripts/supabase-edge/connectivity-http.mjs'))
 await put('README.md',await readFile('docs/beyuno-matching-tls-acceptance.md'))
 for(const p of Object.keys(source.metafile.inputs).filter(p=>!p.startsWith('denied:'))){sourceHashes[p]=sha(await readFile(p))}
 for(const p of ['scripts/supabase-edge/prepare-matching-tls.mjs','scripts/supabase-edge/connectivity-http.mjs','scripts/login-diagnostic/identity.mjs','tests/matching-tls-runtime.test.mjs','tests/matching-readiness-diagnostics.test.mjs','tests/matching-tls-package.test.mjs','tests/capability-catalog.test.mjs','tests/fixtures/capability-readiness-native-client.mjs','tests/fixtures/tls-runtime-client.mjs','tests/fixtures/tls-scram-server.mjs','netlify/certs/supabase-prod-ca.pem','docs/beyuno-matching-tls-acceptance.md'])sourceHashes[p]=sha(await readFile(p))
 const contract={project:'exampleprojectrefabc',function:'beyuno-matching',expectedLedger:63,expectedFingerprint:'f86db9b45fd464514ab2e17256954cdc122908d5d7d52fe8fc1cd38d12b398a7',dispatchAllowed:false,managedDispatchAllowed:false,verifyJwt:false,solverAndOtherFunctions:'unchanged',tls:'immutable verified CA/servername/rejectUnauthorized config; native TLSSocket/authorized; SCRAM server proof; real TLS close',diagnostics:'fixed failure_stage and cleanup enums only; never raw exceptions',restoration:'one pinned disabled-request.json after the single bounded acceptance result, including a known failure; no authenticated retry',local64:'not required or authorized; expected63 rejects installed64 until separately reconciled',approved:false,hostedOperations:'not_executed'}
 await put('contract.json',JSON.stringify(contract,null,2)+'\n')
 const bytes=JSON.stringify({scope:'matching-only TLS and restricted capability compatibility candidate',project:contract.project,approved:false,parentManifestSha256:sha(parentBytes),expectedLedger:63,businessDispatch:false,sourceHashes,hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),bytes,{mode:0o600,flag:'wx'})
 return {root,manifestSha256:sha(bytes),disabledRequestSha256:hashes['disabled-request.json'],readinessRequestSha256:hashes['readiness-request.json'],expectedLedger:63,approved:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){prepareMatchingTls(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.log('MATCHING_TLS_LOCAL_PACKAGING_STOP');process.exitCode=1})}
