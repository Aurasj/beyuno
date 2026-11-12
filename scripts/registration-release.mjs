// Local preparation only: no provider access, secret reads, deployment or SQL execution.
import {readFile,writeFile,lstat,mkdir,realpath} from 'node:fs/promises'
import {createHash,randomUUID} from 'node:crypto'
import {resolve,dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import ts from 'typescript'
import {checkArtifactText} from './check-netlify-build.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex'),quote=s=>"'"+s.replaceAll("'","''")+"'"
export async function prepareRegistrationRelease(configPath,output){
 const configFile=resolve(configPath),root=resolve(output)
 if(['public','dist'].some(p=>root===resolve(p)||root.startsWith(resolve(p)+'/')))throw Error('REGISTRATION_PUBLIC_OUTPUT_REJECTED')
 const info=await lstat(configFile)
 if(!info.isFile()||info.isSymbolicLink()||info.size>8192)throw Error('REGISTRATION_CONFIG_REJECTED')
 const config=JSON.parse(await readFile(configFile,'utf8'))
 if(!config||!['approved,privacy,terms','approved,privacy,terms,translations'].includes(Object.keys(config).sort().join(','))||config.approved!==true)throw Error('REGISTRATION_OWNER_REVIEW_REQUIRED')
 if(config.translations&&(!config.translations.ro||Object.keys(config.translations).join(',')!=='ro'||Object.keys(config.translations.ro).sort().join(',')!=='privacy,terms'))throw Error('REGISTRATION_TRANSLATION_REJECTED')
 const documents={}
 const translations={}
 for(const kind of ['terms','privacy',...(config.translations?['ro.terms','ro.privacy']:[])]){
  const spec=kind.startsWith('ro.')?config.translations.ro[kind.slice(3)]:config[kind]
  if(!spec||Object.keys(spec).sort().join(',')!=='path,sha256,version'||typeof spec.path!=='string'||typeof spec.version!=='string'||!/^[a-f0-9]{64}$/.test(spec.sha256??''))throw Error('REGISTRATION_DOCUMENT_REJECTED')
  const path=resolve(dirname(configFile),spec.path),s=await lstat(path)
  if(!path.endsWith('.txt')||path.includes('/.beyuno-credentials/')||await realpath(path)!==path||!s.isFile()||s.isSymbolicLink()||s.size>160000)throw Error('REGISTRATION_DOCUMENT_REJECTED')
  const bytes=await readFile(path),text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  if(hash(bytes)!==spec.sha256||hash(text)!==spec.sha256)throw Error('REGISTRATION_DOCUMENT_HASH_CHANGED')
  if(/^(?:UNAPPROVED DRAFT|PROIECT NEAPROBAT)\b/m.test(text)||/\[(?:FULL LEGAL NAME|CONTACT ADDRESS|NUMELE COMPLET AL OPERATORULUI|ADRESĂ DE EMAIL|BEFORE (?:ADMISSION|PUBLICATION)|ÎNAINTE DE ADMITERE)/i.test(text))throw Error('REGISTRATION_DOCUMENT_REVIEW_BLOCKED')
  try{checkArtifactText(text);if(/(?:postgres|postgresql):\/\/[^\s/:]+:[^\s@]+@/.test(text))throw Error()}catch{throw Error('REGISTRATION_DOCUMENT_SECRET_REJECTED')}
  if(kind.startsWith('ro.'))translations[kind.slice(3)]={version:spec.version,sha256:spec.sha256,text}
  else documents[kind]={version:spec.version,sha256:spec.sha256,text}
 }
 const helper='src/auth/registration-release.ts',source=await readFile(helper,'utf8')
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023}}).outputText
 const {validateRegistrationRelease}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
 const release={schema_version:1,enabled:true,origin:'https://beyuno.example.invalid',supabase_url:'https://exampleprojectrefabc.supabase.co',...documents,...(config.translations?{translations:{ro:translations}}:{})}
 await validateRegistrationRelease(release)
 try{await lstat(root);throw Error('REGISTRATION_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const terms=randomUUID(),privacy=randomUUID()
 const rowCheck=`(select count(*) from public.legal_documents)=2 and exists(select 1 from public.legal_documents where id='${terms}' and document_type='terms' and is_active and version=${quote(documents.terms.version)}) and exists(select 1 from public.legal_documents where id='${privacy}' and document_type='privacy' and is_active and version=${quote(documents.privacy.version)})`
 // Data preparation, NOT a new migration. No setting/role/publication changes.
 // The active hook still independently owns age, invitation and Terms validation.
 const guard=`do $guard$ begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none' then raise exception 'REGISTRATION_IDENTITY';end if;
 if (select count(*) from supabase_migrations.schema_migrations)<>58 or
 (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m where version<'20261104133748') is distinct from '8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261104133748' and name='restricted_push_execution' and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='c58c5673e76c3de33bb7c9f7c4570865dd9087588c0db7b16b0bafa0c9685b0c')
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261110145543' and name='safety_email_attempt_fence' and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='48235350e47c6b4013fc9f251706e54e1955f6ab2ebcd10a0686e98e7f0bd1dd') then raise exception 'REGISTRATION_LEDGER';end if;
 if exists(select 1 from auth.users) or exists(select 1 from public.profiles) or exists(select 1 from storage.objects)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 or not exists(select 1 from private.notification_config where singleton and not enabled) then raise exception 'REGISTRATION_PRESERVATION';end if;
 end $guard$;\n`
 const start="set local statement_timeout='5s';set local lock_timeout='2s';\n"
 const before="do $empty$ begin if exists(select 1 from public.legal_documents) or exists(select 1 from public.legal_acceptances) then raise exception 'REGISTRATION_EXISTING_LEGAL_RECORDS';end if;end $empty$;\n"
 const after=`do $legal$ begin if not(${rowCheck}) then raise exception 'REGISTRATION_LEGAL_STATE';end if;end $legal$;\n`
 const install='begin;\n'+start+"do $lock$ begin if not pg_try_advisory_xact_lock(2101,1) then raise exception 'REGISTRATION_BUSY';end if;end $lock$;\n"+guard+before+
 `insert into public.legal_documents(id,document_type,version,is_active) values('${terms}','terms',${quote(documents.terms.version)},true),('${privacy}','privacy',${quote(documents.privacy.version)},true);\n`+after+"commit;select 'REGISTRATION_LEGAL_REGISTERED' as code;\n"
 const verify='begin isolation level repeatable read read only;\n'+start+guard+after+"select 'REGISTRATION_LEGAL_READONLY_VERIFIED' as code;rollback;\n"
 const files={'registration-release.json':JSON.stringify(release,null,2)+'\n','01-register-legal.sql':install,'90-verify-legal.sql':verify,
 'README.md':`# Owner-reviewed registration release; not deployed or executed\n\nThis bundle contains public legal text explicitly supplied by the owner. No text was written or legally approved by tooling. Target exampleprojectrefabc; canonical website https://beyuno.example.invalid. Original migrations remain unchanged.\n\n1. Review every legal word, controller/contact, retention/provider evidence, active version and exact file hashes. The application photo-deletion blocker is unchanged. This bundle does NOT approve privacy or production use.\n2. Finish reviewed57/58 installation first. Verify Cloud identity/health, closed signup/anonymous, required Auth hook private.check_signup_age, confirmed email, strict SMTP, clean-init and matching/push seals, no conflicting writes/locks and preserved private bucket configuration. Run the independent prefix-appropriate Cloud checks immediately before any legal metadata operation.\n3. Only after separate approval run01-register-legal.sql ONCE; require REGISTRATION_LEGAL_REGISTERED then90-verify-legal.sql/REGISTRATION_LEGAL_READONLY_VERIFIED. Atomic insertion of exactly two legal metadata rows, no users and no migration ledger change. Existing legal rows or uncertainty mean STOP; no overwrite/retry/deletion. On unknown result inspect only the two expected document IDs/versions and ledger read-only; do not blindly rerun.\n4. Only after approved matching release, beta invitation/admission and deletion readiness plus hosted acceptance, separately approve copying registration-release.json into the frontend publication artifact. Its default repository file stays enabled:false. Verify no-store headers, exact documents/hash/version, current legal metadata and Auth server hook. A UI release never opens Cloud signup by itself. Anonymous remains off; server invitation/age rules remain authoritative.\n5. Rollback is separately approved publication of enabled:false and closure of Cloud signup. Preserve legal metadata/acceptance history and users. Never delete legal rows already referenced by accounts.\n\nNo CLI/API/Cloud mutation, deployment, signup setting or application account is created by this preparer. Production release and device/email testing still require authorization.\n`,
 'source-inputs.json':JSON.stringify({[helper]:hash(source),'scripts/registration-release.mjs':hash(await readFile('scripts/registration-release.mjs')),'scripts/check-netlify-build.mjs':hash(await readFile('scripts/check-netlify-build.mjs'))},null,2)+'\n'}
 await mkdir(root,{recursive:true,mode:0o700});const hashes={}
 for(const [p,b]of Object.entries(files)){await writeFile(join(root,p),b,{mode:0o600,flag:'wx'});hashes[p]=hash(b)}
 const manifest=JSON.stringify({project:'exampleprojectrefabc',requiresLedger:58,cloudOperations:'not_executed',activation:'not_authorized',legalDocuments:2,hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{mode:0o600,flag:'wx'})
 return {root,manifestSha256:hash(manifest),cloudOperations:'not_executed',activation:'not_authorized'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==5||process.argv[2]!=='--prepare')throw Error('REGISTRATION_EXPLICIT_PREPARATION_REQUIRED')
 prepareRegistrationRelease(process.argv[3],process.argv[4]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('REGISTRATION_LOCAL_PREPARATION_UNCONFIRMED');process.exitCode=1})
}
