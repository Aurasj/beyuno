// Reduced disposable PostgreSQL fixture; never connects to Cloud/protected runtime.
import {PGlite} from '@electric-sql/pglite'
import {readFile,mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sqlStatements} from '../../scripts/schema-installation/sql-boundaries.mjs'
import {approvedBackendLedgers} from '../../scripts/serverless/ledger.mjs'
export const id=n=>`64000000-0000-4000-8000-${String(n).padStart(12,'0')}`
export async function openBetaDatabase(){
 const dir=await mkdtemp(join(tmpdir(),'beyuno-open64-'));let db=new PGlite(dir);await db.waitReady;await db.close();db=new PGlite({dataDir:dir,database:'postgres',username:'postgres'});await db.waitReady
 const close=db.close.bind(db);db.close=async()=>{await close();await rm(dir,{recursive:true})}
 await db.exec(`create schema private;create schema auth;create schema storage;create schema supabase_migrations;
 create role anon;create role authenticated;create role service_role;create role supabase_auth_admin;
 create role matching_contract_worker nologin noinherit;create role photo_storage_backend nologin noinherit;create role photo_ingress_backend nologin noinherit;create role photo_ingress_cleanup nologin noinherit;
 create role beyuno_matching_login login noinherit;create role beyuno_photo_login login noinherit;create role beyuno_ingress_login login noinherit;create role beyuno_ingress_cleanup_login login noinherit;
 grant matching_contract_worker to beyuno_matching_login with inherit false,set true;
 grant photo_storage_backend to beyuno_photo_login with inherit false,set true;
 grant photo_ingress_backend to beyuno_ingress_login with inherit false,set true;
 grant photo_ingress_cleanup to beyuno_ingress_cleanup_login with inherit false,set true;
 grant usage on schema auth,private to authenticated,supabase_auth_admin;
 create function auth.jwt() returns jsonb language sql as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create function auth.uid() returns uuid language sql as $$select nullif(auth.jwt()->>'sub','')::uuid$$;
 create function auth.role() returns text language sql as $$select auth.jwt()->>'role'$$;
 create function private.lifecycle_gate() returns void language sql as $$select pg_advisory_xact_lock(2101,1)$$;
 create function private.worker_hash(j jsonb) returns text language sql immutable as $$select encode(sha256(convert_to(j::text,'UTF8')),'hex')$$;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean default false,deleted_at timestamptz,banned_until timestamptz,created_at timestamptz default clock_timestamp(),raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}');
 create table auth.identities(user_id uuid references auth.users,provider text,identity_data jsonb);
 create table auth.sessions(id uuid primary key,user_id uuid references auth.users,not_after timestamptz);
 create table public.profiles(id uuid primary key references auth.users,birth_date date,onboarding_completed_at timestamptz);
 alter table public.profiles enable row level security;grant select,update on public.profiles to authenticated;create policy owned on public.profiles to authenticated using(id=auth.uid()) with check(id=auth.uid());
 create table public.legal_documents(id uuid primary key,document_type text,version text,is_active boolean);
 create table public.legal_acceptances(user_id uuid references auth.users,document_id uuid references public.legal_documents,document_type text check(document_type='terms'),unique(user_id,document_id));
 create table private.beta_environment(singleton boolean primary key,clean_initialized boolean,initialized_at timestamptz);insert into private.beta_environment values(true,false,null);
 create table private.operational_boundary(singleton boolean,production_enabled boolean);insert into private.operational_boundary values(true,false);
 create table private.notification_config(singleton boolean,enabled boolean);insert into private.notification_config values(true,false);
 create table storage.objects(id uuid);create table storage.buckets(id text,public boolean);insert into storage.buckets values('private-profile-photos',false),('private-photo-quarantine',false);
 create table private.beta_account_origins(user_id uuid primary key references auth.users,recorded_at timestamptz default clock_timestamp());
 create table private.beta_admissions(user_id uuid primary key,scope_id uuid,revoked_at timestamptz);
 create table private.beta_invitations(email_digest text primary key,expires_at timestamptz);
 create table private.operational_baselines(user_id uuid,scope_id uuid,origin text);
 create table private.match_participants(user_id uuid);create table private.published_assignments(user_low uuid,user_high uuid);create table private.connections(user_low uuid,user_high uuid);
 create table private.matching_shadow_scopes(fixture_users uuid[]);
 create table private.account_deletions(id uuid primary key default gen_random_uuid(),user_id uuid unique,receipt_hash text,state text default 'queued');
 create table private.account_deletion_objects(request_id uuid,object_key text);
 create table private.photo_operations(user_id uuid,state text);create table private.photo_assets(user_id uuid,object_key text);
 create table private.matching_account_state(user_id uuid primary key,deleting_at timestamptz,safety_excluded boolean);
 create table private.matching_participation(user_id uuid,enabled boolean);
 create table private.profile_disclosure_enrollments(user_id uuid,revoked_at timestamptz);
 create table private.conversation_photo_approvals(user_id uuid,approved boolean,revision bigint);
 create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
 create function private.beta_auto_participate(u uuid) returns void language plpgsql as $$begin
 -- Fixture deliberately does NOT simulate enrollment/matching. No automatic intent is created.
 return;end$$;
 create function private.handle_new_user() returns trigger language plpgsql security definer set search_path='' as $$begin return new;end$$;
 create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();
 create function private.beta_auth_capture() returns trigger language plpgsql security definer set search_path='' as $$begin return null;end$$;
 create trigger zzzz_beta_created after insert on auth.users for each row execute function private.beta_auth_capture();
 create trigger zzzz_beta_confirmed after update of email_confirmed_at on auth.users for each row execute function private.beta_auth_capture();
 create function private.check_signup_age(event jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin return '{}';end$$;
 revoke all on function private.check_signup_age(jsonb),private.handle_new_user(),private.beta_auth_capture() from public,anon,authenticated,service_role;
 grant execute on function private.check_signup_age(jsonb) to supabase_auth_admin;
 create function private.privacy_available(u uuid) returns boolean language sql security definer set search_path='' as $$select exists(select 1 from auth.users where id=u and deleted_at is null and email_confirmed_at is not null)$$;
 create policy privacy_profile_access on public.profiles as restrictive for all to authenticated using(private.privacy_available(id)) with check(private.privacy_available(id));
 create function private.matching_verified_user() returns uuid language plpgsql security definer set search_path='' as $$declare u uuid:=auth.uid();begin if u is null or auth.role()<>'authenticated' or not private.privacy_available(u) then raise exception using errcode='42501';end if;return u;end$$;
 `)
 // Use the exact recorded schema ledger export locally; no business data is imported.
 const exp=JSON.parse(await readFile('.local/beta-readiness/schema59-63-exact-qualification-20261112/production-ledger-export.PRIVATE.json'))
 for(const r of exp.rows)await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[r.version,r.name,r.statements]);
 for(const [v,n] of approvedBackendLedgers().find(p=>p.length===63).slice(exp.rows.length)){const sql=await readFile('supabase/pending-migrations/'+v+'_'+n+'.sql','utf8');await db.query('insert into supabase_migrations.schema_migrations values($1,$2,$3)',[v,n,[sql]])}
 const selectFunction=(source,name)=>{const escaped=name.replaceAll('.','\\.');const st=sqlStatements(source).filter(s=>new RegExp('^create (?:or replace )?function '+escaped+'\\(','i').test(s.text));if(st.length!==1)throw Error('FIXTURE_FUNCTION_BOUNDARY');return st[0].text}
 const secure=await readFile('supabase/migrations/20261008202715_secure_signup.sql','utf8'),closed=await readFile('supabase/migrations/20261019080000_matching_control_fail_closed.sql','utf8'),privacy=await readFile('supabase/pending-migrations/20261022010000_account_privacy.sql','utf8')
 for(const [source,names]of [[secure,['private.handle_new_user']],[closed,['private.check_signup_age','private.beta_admit_new','private.beta_auth_capture']],[privacy,['private.privacy_available']]])for(const name of names)await db.exec(selectFunction(source,name).replace(/^create function /i,'create or replace function '))
 await db.exec('revoke all on function private.beta_admit_new(uuid),private.handle_new_user(),private.beta_auth_capture(),private.privacy_available(uuid) from public,anon,authenticated,service_role;grant execute on function private.privacy_available(uuid) to authenticated;')
 const s=await readFile('supabase/pending-migrations/20261111190358_provider_managed_photo_deletion.sql','utf8'),a=s.indexOf('create or replace function public.request_my_account_deletion(p_confirmation',s.indexOf('do $patch$')),b=s.indexOf('end$body$',a)
 if(a<0||b<0)throw Error('FIXTURE_DELETION_SOURCE_MISSING')
 await db.exec(s.slice(a,b+3)+'$body$;')
 await db.exec('revoke all on function public.request_my_account_deletion(text,text) from public,anon,authenticated,service_role;grant execute on function public.request_my_account_deletion(text,text) to authenticated;')
 return db
}
export async function setActor(db,user,session=id(900),amr=[]){await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:user,role:'authenticated',session_id:session,amr})]);return session}
export async function installSource(db){const p=(await readFile('scripts/open-beta/source-path.txt','utf8')).trim();await db.exec(await readFile(p,'utf8'))}
export async function enablePublic(db,{google=true}={}){
 await db.exec("update private.beta_environment set clean_initialized=true,initialized_at=clock_timestamp()-interval '1 second';")
 await db.query('insert into public.legal_documents values($1,\'terms\',\'beyuno-terms-en-open-beta-v1\',true),($2,\'privacy\',\'beyuno-privacy-en-open-beta-v1\',true)',[id(100),id(101)])
 await db.query("select private.configure_public_registration(true,$1,'beyuno-terms-en-open-beta-v1',$2,'beyuno-privacy-en-open-beta-v1',$3,$4,'owner-approved-public-open-beta-registration')",[google,'a'.repeat(64),'b'.repeat(64),id(102)])
}
export function emailMetadata(overrides={}){return {birth_date:'1990-01-01',age_confirmed:true,terms_accepted:true,privacy_acknowledged:true,terms_version:'beyuno-terms-en-open-beta-v1',privacy_version:'beyuno-privacy-en-open-beta-v1',terms_sha256:'a'.repeat(64),privacy_sha256:'b'.repeat(64),...overrides}}
export async function seedAccount(db,{n=1,google=false,metadata=emailMetadata(),verified=true}={}){
 const user=id(n),session=id(n+9000);await db.query('insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values($1,$2,$3,$4,$5)',[user,`synthetic${n}@example.invalid`,verified?new Date().toISOString():null,JSON.stringify({provider:google?'google':'email'}),JSON.stringify(metadata)])
 if(google)await db.query("insert into auth.identities values($1,'google',$2)",[user,JSON.stringify({email:`synthetic${n}@example.invalid`,sub:'synthetic'+n,email_verified:true})]);await db.query('insert into auth.sessions values($1,$2,null)',[session,user]);return {user,session}
}
export async function complete(db,{request=id(1000),overrides=[]}={}){const args=['1990-01-01','beyuno-terms-en-open-beta-v1','a'.repeat(64),'beyuno-privacy-en-open-beta-v1','b'.repeat(64),true,true,true,request];for(const [i,v] of overrides)args[i]=v;return db.query('select public.complete_public_registration($1,$2,$3,$4,$5,$6,$7,$8,$9) as value',args)}
