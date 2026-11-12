// Offline build guard only. No network, deployment, runtime state or backend access.
import assert from 'node:assert/strict'
import {readFileSync,readdirSync,lstatSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {loadEnv} from 'vite'
export const cloudUrl='https://exampleprojectrefabc.supabase.co'

export function checkPublicEnvironment(env) {
 const allowed=['VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY']
 assert.ok(Object.keys(env).filter(k=>k.startsWith('VITE_')).every(k=>allowed.includes(k)||(k==='VITE_WEB_PUSH_PUBLIC_KEY'&&env[k]==='')),'PUBLIC_VARIABLE_REJECTED')
 assert.equal(env.VITE_SUPABASE_URL,cloudUrl,'CLOUD_TARGET_REQUIRED')
 const key=env.VITE_SUPABASE_PUBLISHABLE_KEY
 let publicKey=typeof key==='string'&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)
 if(!publicKey)try {
  const jwt=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString())
  publicKey=key.split('.').length===3&&jwt.role==='anon'&&jwt.ref==='exampleprojectrefabc'
 }catch{/* Fixed rejection below; never print key/error contents. */}
 assert.ok(publicKey,'PUBLIC_KEY_REQUIRED')
 return true
}
export function checkArtifactText(text) {
 assert.doesNotMatch(text,/sb_secret_[A-Za-z0-9_-]+|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,'PRIVATE_KEY_REJECTED')
 assert.doesNotMatch(text,/["'](?:privateKey|private_key|service_role_key)["']\s*:\s*["'][A-Za-z0-9_+/-]{20,}/,'SECRET_FIELD_REJECTED')
 for(const token of text.matchAll(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)) {
  let payload;try{payload=JSON.parse(Buffer.from(token[0].split('.')[1],'base64url').toString())}catch{throw Error('UNRECOGNIZED_JWT')}
  assert.equal(payload.role,'anon','PRIVILEGED_JWT_REJECTED')
  assert.equal(payload.ref,'exampleprojectrefabc','FOREIGN_JWT_REJECTED')
 }
 // Known inert literals shipped by React Router and the pinned Auth SDK. The
 // SDK is explicitly configured with cloudUrl; CSP independently denies loopback.
 // Do not rewrite third-party bundles to conceal their documented defaults.
 const inertDefaults=new Set(['http://localhost','http://localhost:9999'])
 const local=text.match(/(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/[A-Za-z0-9_./-]*)?/g)??[]
 assert.ok(local.every(url=>inertDefaults.has(url)),'LOCAL_BACKEND_REJECTED')
 assert.doesNotMatch(text,/beyuno_linux_developer_scenario|--linux-worker|--local-synthetic-automation/,'DEVELOPER_EXECUTABLE_REJECTED')
 return {inertDependencyDefaults:local.length}
}
export function checkOutput(dir) {
 let files=0,defaults=0,cloudConfigured=false
 const visit=path=>{
  const stat=lstatSync(path);assert.ok(!stat.isSymbolicLink(),'ARTIFACT_SYMLINK_REJECTED')
  if(stat.isDirectory()){for(const name of readdirSync(path))visit(join(path,name));return}
  assert.ok(stat.isFile()&&stat.size<20*1024*1024,'ARTIFACT_TYPE_OR_SIZE_REJECTED')
  assert.doesNotMatch(path,/(?:\.map$|\.env|vapid|credentials|dev-scenario|\.sql$|\.dump$)/i,'PRIVATE_ARTIFACT_REJECTED')
  const text=readFileSync(path).toString('utf8')
  defaults+=checkArtifactText(text).inertDependencyDefaults
  if(path.endsWith('.js')&&text.includes(cloudUrl))cloudConfigured=true
  files++
 }
 visit(dir);assert.ok(cloudConfigured,'CLOUD_BUILD_REQUIRED')
 for(const name of ['index.html','sw.js','manifest.webmanifest','favicon.svg','apple-touch-icon.png','pwa-192.png','pwa-512.png','pwa-maskable-512.png','api-unavailable.json','registration-release.json'])
  assert.ok(lstatSync(join(dir,name)).isFile(),'PUBLIC_ASSET_REQUIRED')
 return {files,inertDependencyDefaults:defaults}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 try {
  assert.equal(process.argv.length,3,'EXPLICIT_CHECK_REQUIRED')
  const mode=process.argv[2];assert.ok(['--environment','--output'].includes(mode),'EXPLICIT_CHECK_REQUIRED')
  checkPublicEnvironment(loadEnv('production',process.cwd(),'VITE_'))
  const result=mode==='--output'?checkOutput(resolve('dist')):{}
  console.log(JSON.stringify({check:mode==='--output'?'NETLIFY_BUILD_OUTPUT_VERIFIED':'NETLIFY_PUBLIC_ENV_VERIFIED',...result}))
 }catch{console.error('NETLIFY_BUILD_REJECTED: inspect configuration privately; no values were logged.');process.exitCode=1}
}
