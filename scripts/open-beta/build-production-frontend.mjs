// Offline production compilation. Only two public values are read; no hosted action.
import {readFile,writeFile,mkdir,lstat,readdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {build} from 'vite'
import {checkReleasePublicConfiguration,checkReleaseFrontend} from './release-frontend.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
export async function buildProductionFrontend(configFile,output){
 const root=resolve(output)
 if(!root.startsWith(resolve('.local/beta-readiness')+'/'))throw Error('PRODUCTION_PRIVATE_OUTPUT_REQUIRED')
 try{await lstat(root);throw Error('PRODUCTION_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const config=JSON.parse(await readFile(configFile,'utf8'))
 if(Object.keys(config).sort().join(',')!=='VITE_SUPABASE_PUBLISHABLE_KEY,VITE_SUPABASE_URL')throw Error('PRODUCTION_PUBLIC_KEYS_ONLY')
 checkReleasePublicConfiguration(config)
 const sourceHashes={}
 async function sources(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())await sources(p);else if(e.isFile())sourceHashes[p]=sha(await readFile(p));else throw Error('PRODUCTION_SOURCE_TYPE')}}
 await sources('src');await sources('public')
 for(const p of ['vite.config.ts','tsconfig.json','tsconfig.app.json','tsconfig.node.json','package.json','package-lock.json','scripts/open-beta/build-production-frontend.mjs','scripts/open-beta/release-frontend.mjs','scripts/check-netlify-build.mjs'])sourceHashes[p]=sha(await readFile(p))
 await mkdir(root,{recursive:true,mode:0o700})
 // Do not mutate .env.local or consume its local runtime endpoints. Even inherited
 // VITE_* values are removed for this build and restored in this process afterward.
 const inherited=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.startsWith('VITE_')))
 for(const k of Object.keys(inherited))delete process.env[k]
 try{
  await build({mode:'production',envDir:false,define:Object.fromEntries(Object.entries({...config,VITE_WEB_PUSH_PUBLIC_KEY:''}).map(([k,v])=>['import.meta.env.'+k,JSON.stringify(v)])),build:{outDir:join(root,'dist'),emptyOutDir:false,sourcemap:false}})
 }finally{Object.assign(process.env,inherited)}
 for(const [p,h]of Object.entries(sourceHashes))if(sha(await readFile(p))!==h)throw Error('PRODUCTION_CONCURRENT_SOURCE_CHANGE')
 const verification=checkReleaseFrontend(join(root,'dist'),config)
 const release=JSON.parse(await readFile(join(root,'dist/registration-release.json')))
 if(release.enabled!==false)throw Error('PRODUCTION_REGISTRATION_MUST_REMAIN_CLOSED')
 const hashes={};async function walk(dir,prefix=''){for(const e of await readdir(dir,{withFileTypes:true})){const p=prefix+e.name;if(e.isDirectory())await walk(join(dir,e.name),p+'/');else if(e.isFile())hashes['dist/'+p]=sha(await readFile(join(dir,e.name)));else throw Error('PRODUCTION_OUTPUT_TYPE')}}
 await walk(join(root,'dist'))
 const manifest=JSON.stringify({project:'exampleprojectrefabc',approved:false,deployed:false,registrationRelease:'closed',publicConfigurationSource:'owner-authorized read-only Netlify production public variables',publicConfigurationSha256:sha(JSON.stringify(config)),publicKeySha256:sha(config.VITE_SUPABASE_PUBLISHABLE_KEY),environmentFilesLoaded:false,webPushPublicKey:'unconfigured',sourceHashes,hashes,verification},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{flag:'wx',mode:0o600})
 return{root,manifestSha256:sha(manifest),...verification,hostedOperations:'none'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(process.argv.length!==4)throw Error('PRODUCTION_CONFIG_AND_OUTPUT_REQUIRED')
 buildProductionFrontend(process.argv[2],process.argv[3]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('PRODUCTION_FRONTEND_BUILD_UNCONFIRMED; no configuration values displayed');process.exitCode=1})
}
