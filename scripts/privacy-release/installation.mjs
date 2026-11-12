// Local construction only: no credentials, CLI, network or live database.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {transactionBody,verifierBlock,beforeReadOnlyRollback} from '../schema-installation/sql-boundaries.mjs'
import {preparePrivacyReview} from './review.mjs'
import {prepareMatchingRelease} from '../matching-release/installation.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex'),q=s=>"'"+s.replaceAll("'","''")+"'"
export async function preparePrivacyInstallation(output){
 const root=resolve(output);if(['public','dist'].some(p=>root===resolve(p)||root.startsWith(resolve(p)+'/')))throw Error('PRIVACY_PUBLIC_OUTPUT_REJECTED')
 try{await lstat(root);throw Error('PRIVACY_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const c=JSON.parse(await readFile('scripts/privacy-release/candidates.json'));if(c.approved!==false||c.installable!==false)throw Error('PRIVACY_APPROVAL_STATE_REJECTED')
 await mkdir(root,{recursive:true,mode:0o700});await prepareMatchingRelease(join(root,'59'))
 const files={},put=async(p,b)=>{await writeFile(join(root,p),b,{mode:0o600,flag:'wx'});files[p]=hash(b)}
 for(const [stage,key]of [[60,'consent'],[61,'retention']]){
  const p=c.pins[key],source=await readFile(c[key],'utf8');if(hash(source)!==p.sha256)throw Error('PRIVACY_SOURCE_HASH')
  await preparePrivacyReview(join(root,String(stage)),{stage})
  const before=stage===60?await readFile(join(root,'59/90-verify.sql'),'utf8'):await readFile(join(root,'60/90-verify-after60.sql'),'utf8')
  const after=await readFile(join(root,`${stage}/90-verify-after${stage}.sql`),'utf8')
  const inner=transactionBody(source)
  const activity="do $activity$ begin if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state='active' or state like 'idle in transaction%' or state is null)) or exists(select 1 from pg_locks where pid<>pg_backend_pid() and not granted) then raise exception 'PRIVACY_ACTIVITY_UNCONFIRMED';end if;end $activity$;\n"
  const limits="set local statement_timeout='5s';set local lock_timeout='2s';\n"
  const guard="do $lock$ begin if not pg_try_advisory_xact_lock(2101,1) then raise exception 'PRIVACY_BUSY';end if;end $lock$;\n"
  const checks=verifierBlock(after,'verify',`${stage===60?'CONSENT60':'PRIVACY61'}_READONLY_VERIFIED`)
  await put(`${stage}/00-preflight.sql`,beforeReadOnlyRollback(before,activity))
  await put(`${stage}/install.sql`,'begin;\n'+limits+guard+activity+inner+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(p.version)},${q(p.name)},array[${q(source)}]::text[]);\n`+checks+"notify pgrst,'reload schema';\ncommit;\n"+`select '${stage===60?'CONSENT60':'PRIVACY61'}_COMMITTED' as code;\n`)
 }
 await put('95-reconcile-readonly.sql',"begin isolation level repeatable read read only;set local statement_timeout='5s';set local lock_timeout='2s';select count(*)::int as ledger from supabase_migrations.schema_migrations;select version,name,encode(sha256(convert_to(statements[1],'UTF8')),'hex') as source_sha256 from supabase_migrations.schema_migrations where version>='20261110212246' order by version;rollback;\n")
 await put('OWNER-APPROVAL-AND-RUNBOOK.md',await readFile('docs/beyuno-final-owner-approval.md','utf8'))
 // Include nested review/pre-existing59 artifacts in the outer integrity boundary.
 const {readdir}=await import('node:fs/promises');async function walk(dir,prefix=''){for(const e of await readdir(dir,{withFileTypes:true})){const p=prefix+e.name;if(e.isDirectory())await walk(join(dir,e.name),p+'/');else files[p]=hash(await readFile(join(root,p)))}}await walk(root)
 const m={project:'exampleprojectrefabc',approved:false,installable:false,requiresLedger:58,order:[59,60,61],activation:'none',sourcePins:c.pins,sourceHashes:Object.fromEntries(await Promise.all(['scripts/schema-installation/sql-boundaries.mjs','scripts/privacy-release/installation.mjs','scripts/privacy-release/review.mjs','tests/fixtures/privacy-release-db.mjs','tests/privacy-installation.test.mjs','scripts/matching-release/installation.mjs'].map(async p=>[p,hash(await readFile(p))]))),hashes:files};const bytes=JSON.stringify(m,null,2)+'\n';await writeFile(join(root,'manifest.json'),bytes,{mode:0o600,flag:'wx'});return {root,manifestSha256:hash(bytes)}
}
