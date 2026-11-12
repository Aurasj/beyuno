// Offline construction only. No Cloud access or credentials.
import {readFile,writeFile,mkdir,lstat,readdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {transactionBody,verifierBlock,beforeReadOnlyRollback,advanceVerifier} from '../schema-installation/sql-boundaries.mjs'
import {preparePrivacyInstallation} from './installation.mjs'
import {historyDatabase,historySource} from '../../tests/fixtures/history-erasure-db.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex'),q=s=>"'"+s.replaceAll("'","''")+"'"
export async function prepareHistoryInstallation(output){
 const root=resolve(output);if(['public','dist'].some(p=>root===resolve(p)||root.startsWith(resolve(p)+'/')))throw Error('HISTORY_PUBLIC_OUTPUT')
 try{await lstat(root);throw Error('HISTORY_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const c=JSON.parse(await readFile('scripts/privacy-release/candidates.json')),pin=c.pins.erasure
 if(c.approved!==false||c.installable!==false||sha(historySource)!==pin.sha256)throw Error('HISTORY_PIN_OR_APPROVAL')
 await mkdir(root,{recursive:true,mode:0o700});await preparePrivacyInstallation(join(root,'59-61'));await mkdir(join(root,'62'),{mode:0o700})
 const put=async(p,b)=>writeFile(join(root,p),b,{mode:0o600,flag:'wx'})
 const before=await readFile(join(root,'59-61/61/90-verify-after61.sql'),'utf8'),old=JSON.parse(await readFile(join(root,'59-61/61/security-contract.json')))
 const db=await historyDatabase();let rows
 try{rows=(await db.query("select oid::regprocedure::text as signature,encode(sha256(convert_to(prosrc,'UTF8')),'hex') as digest,prosecdef,proconfig from pg_proc where pronamespace='private'::regnamespace and (proname like 'history_%' or proname in('approve_history_erasure','run_history_erasure','messaging_record_guard','matching_history_immutable','operational_immutable')) order by 1")).rows}finally{await db.close()}
 let after=advanceVerifier(before,'PRIVACY61','HISTORY62',61,62)
 for(const n of ['private.messaging_record_guard()','private.matching_history_immutable()']){const a=old.find(r=>r.signature===n),b=rows.find(r=>r.signature===n);if(!a||!b||after.split(a.prosrc_sha256).length!==2)throw Error('HISTORY_VERIFIER_PATCH');after=after.replace(a.prosrc_sha256,b.digest)}
 let extra=`if not exists(select 1 from supabase_migrations.schema_migrations where version=${q(pin.version)} and name=${q(pin.name)} and statements=array[${q(historySource)}]::text[]) then raise exception 'HISTORY62_LEDGER_SOURCE';end if;\n`
 for(const r of rows){extra+=`if not exists(select 1 from pg_proc where oid=to_regprocedure(${q(r.signature)}) and encode(sha256(convert_to(prosrc,'UTF8')),'hex')=${q(r.digest)} and prosecdef=${r.prosecdef} and pg_get_userbyid(proowner)='postgres' and proconfig is not distinct from array[${r.proconfig.map(q).join(',')}]) then raise exception 'HISTORY62_FUNCTION';end if;\n`
 extra+=`if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=to_regprocedure(${q(r.signature)}) and a.grantee<>p.proowner${r.signature==='private.run_history_erasure(integer)'?" and not(a.grantee='privacy_retention_backend'::regrole and a.privilege_type='EXECUTE' and not a.is_grantable)":''}) then raise exception 'HISTORY62_ACL';end if;\n`}
 extra+="if not has_function_privilege('privacy_retention_backend','private.run_history_erasure(integer)','EXECUTE') then raise exception 'HISTORY62_WORKER';end if;\n"
 for(const t of ['history_erasure_policy','history_erasure_receipts']){
 extra+=`if not exists(select 1 from pg_class where oid='private.${t}'::regclass and relrowsecurity and pg_get_userbyid(relowner)='postgres') then raise exception 'HISTORY62_RLS';end if;\n`
 for(const role of ['anon','authenticated','service_role','privacy_retention_backend'])extra+=`if has_table_privilege('${role}','private.${t}','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then raise exception 'HISTORY62_TABLE_ACL';end if;\n`}
 extra+="if (select count(*) from private.history_erasure_policy)<>1 or not exists(select 1 from private.history_erasure_policy where singleton and approved_at is null and approval_id is null and evidence_digest is null and policy->>'version'='closed-history-v1' and policy->>'days'='30' and policy->>'photo_erasure'='unchanged') or exists(select 1 from private.history_erasure_receipts) then raise exception 'HISTORY62_INERT';end if;\n"
 for(const[t,n,fn]of [['history_erasure_policy','history_policy_guard','history_erasure_policy_guard'],['history_erasure_receipts','immutable_history_erasure_receipt','retention_receipt_immutable']])extra+=`if not exists(select 1 from pg_trigger where tgrelid='private.${t}'::regclass and tgname='${n}' and tgenabled='O' and tgtype=27 and tgfoid=to_regprocedure('private.${fn}()')) then raise exception 'HISTORY62_TRIGGER';end if;\n`
 if(after.split('end $verify$;').length!==2)throw Error('HISTORY_VERIFIER_BOUNDARY');after=after.replace('end $verify$;',()=>extra+'end $verify$;')
 const limits="set local statement_timeout='5s';set local lock_timeout='2s';\n",activity="do $activity$ begin if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state='active' or state like 'idle in transaction%' or state is null)) or exists(select 1 from pg_locks where pid<>pg_backend_pid() and not granted) then raise exception 'HISTORY62_ACTIVITY';end if;end $activity$;\n"
 const checks=verifierBlock(after,'verify','HISTORY62_READONLY_VERIFIED')
 const inner=transactionBody(historySource)
 await put('62/00-preflight.sql',beforeReadOnlyRollback(before,activity))
 await put('62/install.sql','begin;\n'+limits+"do $lock$ begin if not pg_try_advisory_xact_lock(2101,1) then raise exception 'HISTORY62_BUSY';end if;end $lock$;\n"+activity+inner+`insert into supabase_migrations.schema_migrations(version,name,statements) values(${q(pin.version)},${q(pin.name)},array[${q(historySource)}]::text[]);\n`+checks+"commit;select 'HISTORY62_COMMITTED' as code;\n")
 await put('62/90-verify.sql',after);await put('62/security-contract.json',JSON.stringify(rows,null,2)+'\n')
 await put('95-reconcile-readonly.sql',await readFile(join(root,'59-61/95-reconcile-readonly.sql')))
 await put('README.md',await readFile('docs/beyuno-next-release-operation.md','utf8'));await put('history-erasure-scope.md',await readFile('docs/beyuno-history-erasure-62.md','utf8'));
 const hashes={};async function walk(dir,prefix=''){for(const e of await readdir(dir,{withFileTypes:true})){const p=prefix+e.name;if(e.isDirectory())await walk(join(dir,e.name),p+'/');else hashes[p]=sha(await readFile(join(root,p)))}}await walk(root)
 const sourceHashes={};for(const p of [c.erasure,'scripts/schema-installation/sql-boundaries.mjs','scripts/privacy-release/candidates.json','scripts/privacy-release/history-installation.mjs','tests/fixtures/history-erasure-db.mjs','scripts/serverless/ledger.mjs'])sourceHashes[p]=sha(await readFile(p))
 const bytes=JSON.stringify({project:'exampleprojectrefabc',approved:false,installable:false,order:[59,60,61,62],requiresLedger:58,sourceHashes,hashes},null,2)+'\n';await put('manifest.json',bytes)
 return {root,manifestSha256:sha(bytes),installable:false}
}
