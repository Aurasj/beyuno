import assert from 'node:assert/strict'
import {readFile,readdir,mkdir,writeFile,lstat,realpath} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {ROOT,STATE} from './policy.mjs'
export const workdir=new URL('../../.local/linux-fresh/',import.meta.url)
const source=new URL('../../supabase/',import.meta.url)
const hash=data=>createHash('sha256').update(data).digest('hex')
async function nativeDirectory(url) {
 const path=fileURLToPath(url).replace(/\/$/,''),s=await lstat(path)
 assert.ok(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o022)===0,'owner_linux_directory_required')
 assert.equal(await realpath(path),path,'canonical_directory_required')
}
async function committedInput(name,digest,baseline) {
 const path=new URL(name,source),s=await lstat(path)
 assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'source_regular_file_required')
 const data=await readFile(path)
 const committed=execFileSync('/usr/bin/git',['show',`${baseline}:supabase/${name}`],{cwd:ROOT,env:{PATH:'/usr/bin:/bin',LANG:'C'},maxBuffer:2*1024*1024,stdio:['ignore','pipe','pipe']})
 assert.equal(hash(committed),digest,'committed_input_identity_changed')
 assert.equal(hash(data),digest,'reviewed_source_input_changed')
 return data
}
export async function verifiedInputs() {
 await nativeDirectory(source)
 const pins=JSON.parse(await readFile(new URL('./inputs.json',import.meta.url),'utf8'))
 assert.equal(pins.baseline,'5a07d189096d2b336c2c8af27a5c41fcd49f8bf0');assert.equal(pins.project,'dating-app')
 const config=await committedInput('config.toml',pins.files['config.toml'],pins.baseline)
 const seed=await committedInput('seed.sql',pins.files['seed.sql'],pins.baseline)
 assert.match(config.toString(),/^project_id = "dating-app"$/m,'committed_source_project_required')
 return {config,seed,baseline:pins.baseline}
}
export async function verifiedMigrations() {
 await nativeDirectory(source);await nativeDirectory(new URL('migrations/',source))
 const expected=JSON.parse(await readFile(new URL('./migrations.json',import.meta.url),'utf8'))
 const files=(await readdir(new URL('migrations/',source))).sort()
 assert.equal(files.length,51);assert.deepEqual(files,Object.keys(expected),'historical_migration_inventory_changed')
 const result=[]
 for(const name of files)result.push({name,data:await committedInput('migrations/'+name,expected[name],'5a07d189096d2b336c2c8af27a5c41fcd49f8bf0')})
 return result
}
export function freshConfig(text) {
 assert.match(text,/^project_id = "dating-app"$/m)
 return text.replace('project_id = "dating-app"','project_id = "beyuno-linux-fresh"').replaceAll('5532','5632').replace('inspector_port = 8083','inspector_port = 8183')
}
export async function prepareProject() {
 assert.equal(process.platform,'linux','fresh_linux_only')
 const migrations=await verifiedMigrations(),inputs=await verifiedInputs()
 await mkdir(new URL('../',workdir),{recursive:true});await nativeDirectory(new URL('../',workdir))
 await mkdir(workdir);await mkdir(new URL('supabase/',workdir));await mkdir(new URL('supabase/migrations/',workdir))
 for(const {name,data} of migrations)await writeFile(new URL('supabase/migrations/'+name,workdir),data,{flag:'wx'})
 await writeFile(new URL('supabase/config.toml',workdir),freshConfig(inputs.config.toString()),{flag:'wx'})
 await writeFile(new URL('supabase/seed.sql',workdir),inputs.seed,{flag:'wx'})
 // Dedicated private HOME, Docker client config, and temp directories. No credentials copied.
 await mkdir(STATE,{mode:0o700})
 for(const name of ['home','docker','tmp'])await mkdir(STATE+'/'+name,{mode:0o700})
 console.log('Prepared verified files and empty private runtime directories only. No Docker or Supabase command was run.')
}
export function assertInputInventory(actual,expected,{runtime=false}={}) {
 const allowed=new Set([...expected,'supabase/','supabase/migrations/'])
 if(runtime)for(const path of ['supabase/.branches/','supabase/.branches/_current_branch','supabase/.temp/'])allowed.add(path)
 assert.equal(new Set(actual).size,actual.length,'duplicate_staged_input')
 assert.ok(actual.every(path=>allowed.has(path)),'unexpected_cli_consumed_input')
 assert.ok(expected.every(path=>actual.includes(path)),'missing_startup_input')
}
export async function inspectProjectTree(root,{runtime=false}={}) {
 const actual=[]
 async function walk(base,prefix='') {
  for(const entry of await readdir(base,{withFileTypes:true})) {
   const path=prefix+entry.name,url=new URL(entry.name+(entry.isDirectory()?'/':''),base),s=await lstat(url)
   assert.ok(!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o022)===0,'owner_staged_input_required')
   if(s.isDirectory()){actual.push(path+'/');await walk(url,path+'/')}
   else {assert.ok(s.isFile()&&s.nlink===1,'regular_staged_input_required');actual.push(path)}
  }
 }
 await nativeDirectory(root);await walk(root)
 const migrations=await verifiedMigrations()
 const expected=['supabase/config.toml','supabase/seed.sql',...migrations.map(m=>'supabase/migrations/'+m.name)]
 assertInputInventory(actual,expected,{runtime})
 if(actual.includes('supabase/.branches/_current_branch'))assert.equal((await readFile(new URL('supabase/.branches/_current_branch',root),'utf8')).trim(),'main','unexpected_branch')
 return migrations
}
export async function verifyProject({runtime=false}={}) {
 await nativeDirectory(new URL('../',workdir))
 const migrations=await inspectProjectTree(workdir,{runtime}),inputs=await verifiedInputs()
 for(const {name,data} of migrations)assert.ok(data.equals(await readFile(new URL('supabase/migrations/'+name,workdir))),'copied_migration_changed')
 assert.equal(await readFile(new URL('supabase/config.toml',workdir),'utf8'),freshConfig(inputs.config.toString()),'fresh_config_changed')
 assert.ok(inputs.seed.equals(await readFile(new URL('supabase/seed.sql',workdir))),'fresh_seed_changed')
}
