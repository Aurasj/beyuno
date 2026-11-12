// Disposable PostgreSQL only. Real migration guards/functions, explicitly reduced baseline tables.
import {readFile,readdir} from 'node:fs/promises'
import {serverlessLedgers} from '../../scripts/serverless/ledger.mjs'
export const cfg=JSON.parse(await readFile('scripts/privacy-release/candidates.json'))
export const source60=await readFile(cfg.consent,'utf8'),source61=await readFile(cfg.retention,'utf8')
export const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
export function functionSource(source,name){const escaped=name.replaceAll('.','\\.');const match=new RegExp('create (?:or replace )?function '+escaped+'\\(','i').exec(source);if(!match)throw Error('FIXTURE_FUNCTION_MISSING');return source.slice(match.index,source.indexOf('$$;',match.index)+3)}
export async function privacyDatabase({stage=61}={}){
 if(![59,60,61].includes(stage))throw Error("FIXTURE_STAGE_REJECTED")
 const {PGlite}=await import('@electric-sql/pglite')
 const db=new PGlite()
 await db.exec(`create schema private;create schema auth;create schema storage;create schema supabase_migrations;
 create table storage.objects(id uuid);create table storage.buckets(id text,public boolean,file_size_limit bigint,allowed_mime_types text[]);insert into storage.buckets values('private-profile-photos',false,5000000,array['image/jpeg']),('private-photo-quarantine',false,2500028,array['application/octet-stream']);
 create table private.notification_config(singleton boolean,enabled boolean);insert into private.notification_config values(true,false);
 create role anon;create role authenticated;create role service_role;create role matching_contract_worker;create role photo_storage_backend;create role photo_ingress_backend;create role photo_ingress_cleanup;
 grant usage on schema private,auth to authenticated;
 create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
 create table auth.users(id uuid primary key,email_confirmed_at timestamptz,is_anonymous boolean default false,deleted_at timestamptz,banned_until timestamptz,created_at timestamptz default clock_timestamp());
 create table auth.sessions(id uuid primary key,user_id uuid references auth.users,not_after timestamptz);
 create function auth.uid() returns uuid language sql as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
 create function auth.jwt() returns jsonb language sql as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)$$;
 create function auth.role() returns text language sql as $$select auth.jwt()->>'role'$$;
 create function private.lifecycle_gate() returns void language plpgsql as $$begin if current_setting('transaction_isolation')<>'read committed' then raise exception using errcode='25000';end if;perform pg_advisory_xact_lock(2101,1);end$$;
 create function private.worker_hash(j jsonb) returns text language sql immutable as $$select encode(sha256(convert_to(j::text,'UTF8')),'hex')$$;
 create table private.account_deletions(user_id uuid);
 create table private.operational_boundary(singleton boolean,production_enabled boolean check(not production_enabled));insert into private.operational_boundary values(true,false);
 create table private.beta_environment(singleton boolean,clean_initialized boolean);insert into private.beta_environment values(true,false);
 create table private.production_round_permits(round_date date,cohort uuid[],revoked_at timestamptz);
 create table private.beta_admissions(user_id uuid,scope_id uuid,revoked_at timestamptz);
 create table public.profiles(id uuid primary key references auth.users,gender text,birth_date date);
 create table public.legal_documents(id uuid primary key,document_type text,is_active boolean);
 create table public.legal_acceptances(user_id uuid,document_id uuid);
 create table private.matching_shadow_scopes(round_id uuid,fixture_users uuid[]);
 create table private.matching_rounds(id uuid primary key,cutoff_at timestamptz,published_at timestamptz,state text,round_date date default current_date);
 create table private.matching_round_participants(round_id uuid,user_id uuid,cutoff_eligible boolean,withdrawn_at timestamptz,withdrawal_reason text);
 create table private.matching_input_heads(user_id uuid primary key,first_admitted_at timestamptz,version bigint);
 create table private.matching_input_versions(user_id uuid,version bigint,admitted_at timestamptz,facts jsonb);
 create function private.matching_history_now() returns timestamptz language sql as $$select clock_timestamp()$$;
 create table private.daily_matches(id uuid,round_id uuid,conversation_id uuid,state text,resolved_at timestamptz);
 create table private.conversations(id uuid primary key,user_low uuid,user_high uuid,state text,closed_at timestamptz);
 create table private.profile_disclosure_enrollments(user_id uuid,revoked_at timestamptz,revision bigint,policy_version text,notice_version text,origin text,fixture_round uuid);
 create function private.safety_legacy_matching_facts(u uuid) returns jsonb language sql as $$select jsonb_build_object('preferences',(select to_jsonb(d) from public.dating_preferences d where user_id=u),'restricted',false)$$;
 ` .replace(/ create function private\.safety_legacy_matching_facts[^]*$/,''))
 await db.exec(await readFile('supabase/migrations/20261011160000_create_dating_preferences.sql','utf8'))
 await db.exec(`create function private.safety_legacy_matching_facts(u uuid) returns jsonb language sql as $$select jsonb_build_object('preferences',(select to_jsonb(d) from public.dating_preferences d where user_id=u),'restricted',false)$$;
 create function private.safety_legacy_disclosure_eligible(u uuid) returns boolean language sql as $$select exists(select 1 from public.profiles where id=u)$$;`)
 const safety=await readFile('supabase/migrations/20261020010000_safety_reporting_moderation.sql','utf8')
 await db.exec(safety.slice(safety.indexOf('create table private.safety_moderators'),safety.indexOf('create function private.safety_now')))
 await db.exec(functionSource(safety,'private.safety_now'));await db.exec(functionSource(safety,'private.safety_restricted'))
 const privacy=await readFile('supabase/pending-migrations/20261022010000_account_privacy.sql','utf8')
 for(const n of ['private.privacy_available','private.matching_verified_user'])await db.exec(functionSource(privacy,n))
 const sources=JSON.parse(await readFile('scripts/privacy-release/consent-inputs.json'))
 await db.exec(functionSource(safety,'private.disclosure_profile_eligible'))
 const v2=await readFile('supabase/pending-migrations/20261022020000_disclosure_photo_notice.sql','utf8');await db.exec(functionSource(v2,'private.profile_disclosure_active'))
 for(const [sig,{body}]of Object.entries(sources)){
  const n=sig.split('(')[0];let params='u uuid'
  if(n.endsWith('profile_disclosure_active'))params='u uuid,rid uuid default null'
  if(n.endsWith('production_release_enabled'))params=''
  await db.exec(`create function ${n}(${params}) returns ${n.endsWith('matching_current_facts')?'jsonb':'boolean'} language ${n.endsWith('matching_current_facts')?'plpgsql':'sql'} volatile security definer set search_path='' as $body$${body}$body$;`)
 }
 await db.exec('revoke all on function private.matching_current_facts(uuid),private.production_release_enabled(),private.profile_disclosure_active(uuid,uuid),private.disclosure_profile_eligible(uuid) from public,anon,authenticated,service_role')
 const history=await readFile('supabase/migrations/20261012210000_matching_eligibility_snapshots.sql','utf8')
 for(const n of ['private.matching_capture_input','private.matching_capture_source','private.matching_history_immutable'])await db.exec(functionSource(history,n))
 await db.exec(`create trigger zz_matching_history after insert or update or delete on public.dating_preferences for each row execute function private.matching_capture_source();create trigger immutable_history before update or delete on private.matching_input_versions for each row execute function private.matching_history_immutable();`)
 const oldDisclosure=await readFile('supabase/migrations/20261015020000_conversation_profile_disclosure.sql','utf8');await db.exec(functionSource(oldDisclosure,'public.revoke_profile_disclosure_enrollment'))
 const notice53=await readFile('supabase/pending-migrations/20261022020000_disclosure_photo_notice.sql','utf8');await db.exec(functionSource(notice53,'private.disclosure_notice_version'))
 await db.exec(functionSource(safety,'private.safety_immutable'))
 for(const table of ['safety_audit','safety_notices','safety_receipts'])await db.exec(`create trigger immutable_safety before update or delete on private.${table} for each row execute function private.safety_immutable()`)
 const msg=await readFile('supabase/migrations/20261014020000_messaging_foundations.sql','utf8')
 await db.exec(functionSource(msg,'private.messaging_text_valid'));await db.exec(msg.slice(msg.indexOf('create table private.messages'),msg.indexOf('alter table private.messages')))
 await db.exec(functionSource(msg,'private.messaging_record_guard'));await db.exec('create trigger immutable_messages before insert or update or delete on private.messages for each row execute function private.messaging_record_guard()')
 const email=await readFile('supabase/pending-migrations/20261110145543_safety_email_attempt_fence.sql','utf8');await db.exec(email.slice(email.indexOf('alter table private.safety_email_outbox'),email.indexOf('create or replace function private.safety_email_claim')))
 const historical=(await readdir('supabase/migrations')).filter(n=>n.endsWith('.sql'))
 for(const [v,n]of serverlessLedgers().at(-1)){
  let source=null;if(v!=='20261008182248'){const name=v+'_'+n+'.sql';source=await readFile((historical.includes(name)?'supabase/migrations/':'supabase/pending-migrations/')+name,'utf8')}
  await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[v,n,source===null?null:[source]])
 }
 const baselineHash=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as hash from supabase_migrations.schema_migrations m where version<'20261104133748'")).rows[0].hash
 // Isolated fixture identity/history representations only; source bytes and function bodies stay pinned.
 const fixture=sql=>sql.replaceAll("current_database()<>'postgres'","current_database()<>'template1'").replaceAll('8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da',baselineHash)
 await db.exec('revoke all on all functions in schema private from public,anon,authenticated,service_role;grant execute on function private.privacy_available(uuid) to authenticated')
 if(stage===59)return db
 await db.exec(fixture(source60))
 await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[cfg.consent.split('/').at(-1).slice(0,14),'sensitive_dating_consent',[source60]])
 if(stage===60)return db
 await db.exec(fixture(source61))
 // Isolated fixture metadata only; a real installer must record this atomically.
 await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[cfg.retention.split('/').at(-1).slice(0,14),'bounded_privacy_retention',[source61]])
 return db
}
export async function actor(db,n=1){await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id(n),session_id:id(100+n),role:'authenticated'})]);await db.exec('set role authenticated')}
export async function owner(db){await db.exec("reset role;set request.jwt.claims=''")}
export async function seedPerson(db,n=1){
 await owner(db);await db.query('insert into auth.users(id,email_confirmed_at) values($1,clock_timestamp())',[id(n)]);await db.query('insert into auth.sessions values($1,$2,null)',[id(100+n),id(n)]);await db.query("insert into public.profiles values($1,'woman','1996-01-01')",[id(n)])
 await db.query("insert into public.legal_documents values($1,'terms',true),($2,'privacy',true) on conflict do nothing",[id(900),id(901)]);await db.query('insert into public.legal_acceptances values($1,$2)',[id(n),id(900)])
}
export async function choice(db,action,request=301){const b=(await db.query('select public.get_dating_preference_consent() as v')).rows[0].v;return db.query('select public.set_dating_preference_consent($1,$2,$3,$4,$5,true) as v',[action,b.version,b.notice_digest,b.revision,id(request)])}
