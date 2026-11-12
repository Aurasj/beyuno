// Reduced isolated PostgreSQL fixture, not hosted Auth/Storage/concurrency proof.
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {approvedBackendLedgers} from '../../scripts/serverless/ledger.mjs'
export const candidate=JSON.parse(await readFile('scripts/managed-photo/candidate.json'))
export const source=await readFile(candidate.path,'utf8')
export const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
export function fn(sql,name){const start=sql.search(new RegExp('create (?:or replace )?function '+name.replaceAll('.','\\.')+'\\('));if(start<0)throw Error('FUNCTION_MISSING:'+name);const end=sql.indexOf('$$;',sql.indexOf('$$',start)+2);return sql.slice(start,end+3)}
export async function managedDatabase({install=true}={}){
 const db=new PGlite()
 await db.exec(`create schema private;create schema auth;create schema storage;create schema supabase_migrations;
 create role anon;create role authenticated;create role service_role;create role account_privacy_backend nologin noinherit;create role photo_storage_backend;create role photo_ingress_backend;create role photo_ingress_cleanup;create role privacy_retention_backend;grant usage on schema private to account_privacy_backend;
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.actor',true),'')::uuid$$;
 create function auth.role() returns text language sql as $$select 'authenticated'::text$$;
 create function auth.jwt() returns jsonb language sql as $$select coalesce(nullif(current_setting('test.jwt',true),''),'{}')::jsonb$$;
 create function private.lifecycle_gate() returns void language sql as $$select pg_advisory_xact_lock(2101,1)$$;
 create table auth.users(id uuid primary key,deleted_at timestamptz,email_confirmed_at timestamptz default now(),is_anonymous boolean default false,banned_until timestamptz,encrypted_password text default '',raw_user_meta_data jsonb default '{}',raw_app_meta_data jsonb default '{}',confirmation_token text default '',recovery_token text default '',email_change_token_current text default '',email_change_token_new text default '',phone_change_token text default '',reauthentication_token text default '',reauthentication_sent_at timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
 create table auth.identities(user_id uuid,identity_data jsonb);create table auth.one_time_tokens(user_id uuid);create table auth.mfa_factors(user_id uuid);create table auth.refresh_tokens(user_id text);
 create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,owner uuid,owner_id text,metadata jsonb,primary key(bucket_id,name));
 create table storage.buckets(id text primary key,public boolean);insert into storage.buckets values('private-profile-photos',false),('private-photo-quarantine',false);
 create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
 create table private.account_deletions(id uuid primary key default gen_random_uuid(),user_id uuid unique,receipt_hash text,state text default 'queued',requested_at timestamptz default now(),access_closed_at timestamptz default now(),operational_erasure_at timestamptz);
 create table private.account_deletion_objects(request_id uuid,object_key text,verified_at timestamptz,primary key(request_id,object_key));
 create table private.matching_account_state(user_id uuid primary key,deleting_at timestamptz,safety_excluded boolean);
 create table private.matching_shadow_scopes(fixture_users uuid[]);create table private.operational_baselines(user_id uuid,scope_id uuid,origin text);
 create table private.matching_participation(user_id uuid,enabled boolean);create table private.profile_disclosure_enrollments(user_id uuid,revoked_at timestamptz);create table private.conversation_photo_approvals(user_id uuid,approved boolean,revision bigint);
 create table private.photo_accounts(user_id uuid,active_asset uuid);
 create table private.photo_operations(user_id uuid,request_id uuid,state text,primary key(user_id,request_id));
 create table private.photo_assets(id uuid default gen_random_uuid(),user_id uuid,request_id uuid,object_key text,state text,cleanup_request uuid,primary key(id));
 create table private.photo_gallery_items(user_id uuid);create table private.photo_gallery_changes(user_id uuid);create table private.profile_interests(user_id uuid);
 create table public.profiles(id uuid);create table public.dating_preferences(user_id uuid);
 create table private.photo_ingress_uploads(id uuid primary key,user_id uuid,session_id uuid,state text,fence bigint default 0,wrapped_key text,processing_until timestamptz,cleanup_until timestamptz,cleanup_token uuid,cleanup text default 'pending');
 create table private.photo_ingress_chunks(upload_id uuid,chunk_index integer,object_key text,state text,primary key(upload_id,chunk_index));
 create table private.photo_ingress_erasure_debt(request_id uuid,upload_id uuid,object_key text,primary key(request_id,object_key));
 create function private.privacy_available(u uuid) returns boolean language sql as $$select exists(select 1 from auth.users where id=u and deleted_at is null) and not exists(select 1 from private.account_deletions where user_id=u)$$;
 `)
 const old=await readFile('supabase/pending-migrations/20261022010000_account_privacy.sql','utf8'),ingress=await readFile('supabase/pending-migrations/20261030162412_photo_ingress_quarantine.sql','utf8')
 for(const name of ['public.request_my_account_deletion','public.get_account_deletion_status','private.privacy_object_verified','private.privacy_finish_operational'])await db.exec(fn(old,name))
 await db.exec('revoke all on function public.request_my_account_deletion(text,text),public.get_account_deletion_status(text) from public,anon,authenticated,service_role;grant execute on function public.request_my_account_deletion(text,text) to authenticated;grant execute on function public.get_account_deletion_status(text) to anon,authenticated;');
 await db.exec('revoke all on function private.privacy_object_verified(uuid,text),private.privacy_finish_operational(uuid) from public,anon,authenticated,service_role;grant execute on function private.privacy_object_verified(uuid,text),private.privacy_finish_operational(uuid) to account_privacy_backend;');
 await db.exec(fn(ingress,'private.privacy_job'));await db.exec('revoke all on function private.privacy_job(uuid) from public,anon,authenticated,service_role;grant execute on function private.privacy_job(uuid) to account_privacy_backend;');await db.exec(fn(ingress,'private.photo_ingress_account_delete'));await db.exec(fn(ingress,'private.photo_ingress_retention_fence'))
 await db.exec('create trigger photo_ingress_account_delete after insert on private.account_deletions for each row execute function private.photo_ingress_account_delete();create trigger photo_ingress_retention_fence before update on private.account_deletions for each row execute function private.photo_ingress_retention_fence();')
 for(const [version,name]of approvedBackendLedgers().find(p=>p.length===62))await db.query('insert into supabase_migrations.schema_migrations values($1,$2,array[\'fixture\'])',[version,name])
 try{if(install)await db.exec(source.replace("current_database()<>'postgres'","current_database()<>'template1'"))}catch(e){await db.close();throw e}
 return db
}
export async function seedManaged(db,{n=1,objects=1,quarantine=false}={}){
 const user=id(n),request=id(n+1000),upload=id(n+2000)
 await db.query('insert into auth.users(id) values($1)',[user]);await db.query('insert into private.matching_account_state values($1,now(),true)',[user])
 const keys=[]
 for(let i=0;i<objects;i++){const key=id(n*100+i)+'.jpg';keys.push({bucket:'private-profile-photos',key,kind:'processed'});await db.query("insert into private.photo_assets(user_id,request_id,object_key,state) values($1,$2,$3,'active')",[user,id(n+5000+i),key]);await db.query('insert into storage.objects(bucket_id,name,owner) values($1,$2,$3)',['private-profile-photos',key,user])}
 if(quarantine){await db.query("insert into private.photo_ingress_uploads(id,user_id,state,cleanup) values($1,$2,'committed','pending')",[upload,user]);const key=id(n+3000)+'.bin';keys.push({bucket:'private-photo-quarantine',key,kind:'quarantine'});await db.query("insert into private.photo_ingress_chunks values($1,0,$2,'received')",[upload,key]);await db.query('insert into storage.objects(bucket_id,name,owner) values($1,$2,$3)',['private-photo-quarantine',key,user])}
 await db.query('insert into private.account_deletions(id,user_id,receipt_hash) values($1,$2,$3)',[request,user,'a'.repeat(64)])
 await db.query('insert into private.account_deletion_objects(request_id,object_key) select $1,object_key from private.photo_assets where user_id=$2',[request,user])
 return {user,request,keys,upload}
}
