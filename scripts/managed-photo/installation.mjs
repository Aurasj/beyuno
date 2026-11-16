// NEW unapproved63 review bundle; preserves every earlier installation artifact.
import {readFile,writeFile,mkdir,lstat,readdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {transactionBody,beforeReadOnlyRollback,advanceVerifier} from '../schema-installation/sql-boundaries.mjs'
import {prepareHistoryInstallation} from '../privacy-release/history-installation.mjs'
import {managedDatabase} from '../../tests/fixtures/managed-photo-db.mjs'
import {approvedBackendLedgers} from '../serverless/ledger.mjs'
import {exactLedgerGuardSql} from '../prepare-beta-deployment.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex'),q=s=>"'"+s.replaceAll("'","''")+"'"
export async function prepareManagedPhotoInstallation(output){
 const root=resolve(output)
 if(!root.startsWith(resolve('.local/beta-readiness')+'/'))throw Error('PMD_PRIVATE_OUTPUT_REQUIRED')
 try{await lstat(root);throw Error('PMD_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const pin=JSON.parse(await readFile('scripts/managed-photo/candidate.json')),source=await readFile(pin.path,'utf8'),implementation=await readFile('scripts/photo-erasure-implementation/implementation-manifest.json')
 if(pin.approved!==false||pin.installable!==false||sha(source)!==pin.sha256||sha(implementation)!=='3221fd57897e9496bb5de8022abfd6ff34ee7a1139049cc0868e9553d5fc2e8f')throw Error('PMD_SOURCE_PIN_REQUIRED')
 const ledger=approvedBackendLedgers().find(prefix=>prefix.length===63);if(ledger.length!==63)throw Error('PMD_EXACT63_REQUIRED')
 await mkdir(root,{recursive:true,mode:0o700});await prepareHistoryInstallation(join(root,'59-62'));await mkdir(join(root,'63'),{mode:0o700})
 const put=(p,b)=>writeFile(join(root,p),b,{mode:0o600,flag:'wx'})
 const db=await managedDatabase();let functions,tables,physical
 try{
  functions=(await db.query(`select p.oid::regprocedure::text as signature,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') as digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace where (n.nspname='private' and (p.proname like 'managed_photo_%' or p.proname in('approve_managed_photo_policy','register_managed_photo_authority','reconcile_managed_photo_job'))) or (n.nspname='public' and p.proname in('request_my_account_deletion','get_account_deletion_status')) order by 1`)).rows
  tables=(await db.query("select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname like 'managed_photo_%' and c.relkind='r' order by 1")).rows.map(r=>r.relname)
  physical=(await db.query("select oid::regprocedure::text as signature,encode(sha256(convert_to(prosrc,'UTF8')),'hex') as digest from pg_proc where oid in('private.privacy_object_verified(uuid,text)'::regprocedure,'private.privacy_finish_operational(uuid)'::regprocedure,'private.privacy_job(uuid)'::regprocedure,'private.photo_ingress_retention_fence()'::regprocedure)")).rows
 }finally{await db.close()}
 let checks=''
 for(const r of [...functions,...physical])checks+=`if not exists(select 1 from pg_proc where oid=to_regprocedure(${q(r.signature)}) and encode(sha256(convert_to(prosrc,'UTF8')),'hex')=${q(r.digest)} and prosecdef and pg_get_userbyid(proowner)='postgres' and proconfig=array['search_path=""']) then raise exception 'PMD63_FUNCTION_SOURCE';end if;\n`
 const publicAcl={'public.request_my_account_deletion(text,text)':['authenticated'],'public.get_account_deletion_status(text)':['anon','authenticated']}
 for(const [signature,roles]of Object.entries(publicAcl)){
  checks+=`if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=to_regprocedure(${q(signature)}) and a.grantee<>p.proowner and not(a.grantee=any(array[${roles.map(r=>q(r)+'::regrole').join(',')}]) and a.privilege_type='EXECUTE' and not a.is_grantable)) then raise exception 'PMD63_PUBLIC_ACL';end if;\n`
  for(const role of roles)checks+=`if not has_function_privilege(${q(role)},${q(signature)},'EXECUTE') then raise exception 'PMD63_PUBLIC_EXECUTE';end if;\n`
 }
 const worker=['private.managed_photo_command(text,uuid,uuid,bigint,jsonb)','private.managed_photo_finish_account(uuid,uuid,bigint)']
 for(const r of functions.filter(r=>r.signature.startsWith('private.'))){checks+=`if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=to_regprocedure(${q(r.signature)}) and a.grantee<>p.proowner${worker.includes(r.signature)?" and not(a.grantee='account_privacy_backend'::regrole and a.privilege_type='EXECUTE' and not a.is_grantable)":''}) then raise exception 'PMD63_FUNCTION_ACL';end if;\n`}
 for(const name of worker)checks+=`if not has_function_privilege('account_privacy_backend',${q(name)},'EXECUTE') then raise exception 'PMD63_WORKER_EXECUTE';end if;\n`
 for(const t of tables){
  checks+=`if not exists(select 1 from pg_class where oid='private.${t}'::regclass and relrowsecurity and pg_get_userbyid(relowner)='postgres') or exists(select 1 from pg_policy where polrelid='private.${t}'::regclass) then raise exception 'PMD63_TABLE_RLS';end if;\n`
  checks+=`if exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where c.oid='private.${t}'::regclass and a.grantee<>c.relowner) then raise exception 'PMD63_TABLE_ACL';end if;\n`
  if(t!=='managed_photo_jobs'){const trigger=t==='managed_photo_policy'?'immutable_managed_photo_policy':t==='managed_photo_authorities'?'immutable_managed_photo_authority':'immutable_managed_photo_evidence';checks+=`if not exists(select 1 from pg_trigger where tgrelid='private.${t}'::regclass and tgname='${trigger}' and tgenabled='O' and tgtype=27) then raise exception 'PMD63_IMMUTABILITY';end if;\n`}
  if(t!=='managed_photo_policy')checks+=`if exists(select 1 from private.${t}) then raise exception 'PMD63_EMPTY_INSTALLATION';end if;\n`
 }
 for(const [table,column]of [['managed_photo_jobs','physical_erasure_verified'],['managed_photo_jobs','account_erasure_complete'],['managed_photo_receipts','physical_erasure_verified']])checks+=`if not exists(select 1 from pg_attribute where attrelid='private.${table}'::regclass and attname='${column}' and attnotnull) or not exists(select 1 from pg_constraint where conrelid='private.${table}'::regclass and contype='c' and lower(pg_get_constraintdef(oid)) like '%not ${column}%') then raise exception 'PMD63_FALSE_PROOF_CONSTRAINT';end if;\n`
 checks+="if (select count(*) from private.managed_photo_policy)<>1 or not exists(select 1 from private.managed_photo_policy where singleton and approved_at is null and review_until is null and approval_id is null) then raise exception 'PMD63_POLICY_NOT_INERT';end if;\n"
 for(const [table,name,fn]of [['private.photo_assets','managed_photo_capture','private.managed_photo_capture_write()'],['private.photo_ingress_chunks','managed_photo_capture','private.managed_photo_capture_write()'],['storage.objects','managed_photo_storage_fence','private.managed_photo_storage_fence()'],['private.account_deletions','aaa_managed_photo_capture','private.managed_photo_capture_request()']])checks+=`if not exists(select 1 from pg_trigger where tgrelid=${q(table)}::regclass and tgname=${q(name)} and tgenabled='O' and tgfoid=to_regprocedure(${q(fn)})) then raise exception 'PMD63_TRIGGER';end if;\n`
 for(const t of ['managed_photo_jobs','managed_photo_receipts','managed_photo_authority_receipts'])checks+=`if not exists(select 1 from pg_trigger where tgrelid='private.${t}'::regclass and tgname='managed_photo_commit_lease' and tgenabled='O' and tgdeferrable and tginitdeferred and tgfoid='private.managed_photo_commit_lease()'::regprocedure) then raise exception 'PMD63_COMMIT_FENCE';end if;\n`
 const activity="do $activity$ begin if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state='active' or state like 'idle in transaction%' or state is null)) or exists(select 1 from pg_locks where pid<>pg_backend_pid() and not granted) then raise exception 'PMD63_ACTIVITY';end if;end $activity$;\n"
 const identity="do $owner$ begin if current_database()<>'postgres' or session_user<>'postgres' or current_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null then raise exception 'PMD63_OWNER';end if;end $owner$;\n"
 const before=await readFile(join(root,'59-62/62/90-verify.sql'),'utf8')
 await put('63/00-preflight.sql',beforeReadOnlyRollback(before,activity))
 let after=advanceVerifier(before,'HISTORY62','PMD63',62,63)
 if(after.split('end $verify$;').length!==2)throw Error('PMD63_VERIFIER_BOUNDARY')
 after=after.replace('end $verify$;',checks+'end $verify$;')
 after=beforeReadOnlyRollback(after,exactLedgerGuardSql(ledger))
 await put('63/90-verify.sql',after)
 const inner=transactionBody(source)
 const limits="set local statement_timeout='5s';set local lock_timeout='2s';\n"
 await put('63/install.sql','begin;\n'+limits+identity+activity+exactLedgerGuardSql(ledger.slice(0,-1))+"do $lock$ begin if not pg_try_advisory_xact_lock(2101,1) then raise exception 'PMD63_BUSY';end if;end $lock$;\n"+inner+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(pin.version)},${q(pin.name)},array[${q(source)}]::text[]);\n`+exactLedgerGuardSql(ledger)+'do $verify$ begin\n'+checks+"end $verify$;\ncommit;select 'PMD63_COMMITTED' as code;\n")
 await put('63/security-contract.json',JSON.stringify({functions,physical,tables},null,2)+'\n')
 await put('95-reconcile-readonly.sql',"begin read only;"+identity+"select version,name,case when cardinality(statements)=1 then encode(sha256(convert_to(statements[1],'UTF8')),'hex') end as hash from supabase_migrations.schema_migrations order by version;rollback;\n")
 await put('README.md',await readFile('docs/beyuno-managed-photo63-acceptance.md'))
 const hashes={};async function walk(dir,prefix=''){for(const e of await readdir(dir,{withFileTypes:true})){const p=prefix+e.name;if(e.isDirectory())await walk(join(dir,e.name),p+'/');else hashes[p]=sha(await readFile(join(root,p)))}}await walk(root)
 const sourceHashes={};for(const p of [pin.path,'supabase/pending-migrations/20261110212246_matching_beta_release.sql','supabase/pending-migrations/20261111160403_sensitive_dating_consent.sql','supabase/pending-migrations/20261111160404_bounded_privacy_retention.sql','supabase/pending-migrations/20261111180235_bounded_history_erasure.sql','scripts/schema-installation/sql-boundaries.mjs','scripts/matching-release/installation.mjs','scripts/privacy-release/installation.mjs','scripts/privacy-release/history-installation.mjs','scripts/privacy-release/review.mjs','tests/schema-packaging-boundaries.test.mjs','scripts/managed-photo/candidate.json','scripts/managed-photo/installation.mjs','tests/fixtures/managed-photo-db.mjs','scripts/serverless/ledger.mjs','docs/beyuno-managed-photo63-acceptance.md'])sourceHashes[p]=sha(await readFile(p))
 const bytes=JSON.stringify({project:'exampleprojectrefabc',approved:false,installable:false,requiresLedger:58,order:[59,60,61,62,63],sourceHashes,hashes},null,2)+'\n';await put('manifest.json',bytes)
 return {root,manifestSha256:sha(bytes),installable:false}
}
