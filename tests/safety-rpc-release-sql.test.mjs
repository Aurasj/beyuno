import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

const migration=await readFile(new URL('../supabase/pending-migrations/20261117150000_safety_rpc_owner_gated_release.sql',import.meta.url),'utf8')
const functions=[
 ['submit_safety_report','uuid,text,text,uuid'],
 ['submit_safety_appeal','uuid,text,uuid'],
 ['get_moderation_queue','uuid'],
 ['get_moderation_context','uuid,text,uuid'],
 ['claim_moderation_report','uuid,bigint,uuid'],
 ['decide_moderation_report','uuid,bigint,text,text,boolean,uuid'],
 ['review_safety_appeal','uuid,bigint,text,text,text,boolean,uuid,boolean'],
]
const ownerId='11111111-1111-4111-8111-111111111111'
const otherId='22222222-2222-4222-8222-222222222222'

async function fixture(){
 const db=new PGlite()
 await db.exec([
  'create schema private; create schema auth;',
  'create role anon; create role authenticated; create role service_role;',
  'create table private.safety_moderators(user_id uuid,active boolean,can_reconsider boolean);',
  'create table auth.users(id uuid,email_confirmed_at timestamptz,deleted_at timestamptz,is_anonymous boolean,banned_until timestamptz);',
  'create table private.matching_account_state(user_id uuid,suspended_at timestamptz,deleting_at timestamptz,safety_excluded boolean);',
  'create function private.safety_restricted(uuid) returns boolean language sql as $$ select false $$;'
 ].join('\n'))
 for(const [name,args] of functions){
  await db.exec("create function public."+name+"("+args+") returns void language plpgsql security definer set search_path to '' as $$ begin return; end $$;")
 }
 return db
}

async function deniedMigration(db){
 await assert.rejects(db.exec(migration))
 for(const [name,args] of functions){
  const allowed=(await db.query("select has_function_privilege('authenticated',$1,'EXECUTE') as allowed",['public.'+name+'('+args+')'])).rows[0].allowed
  assert.equal(allowed,true,'existing authenticated ACL remains unchanged after rejected guard: '+name)
 }
}

test('safety RPC migration refuses zero, multiple and ineligible moderators',{timeout:60000},async()=>{
 const db=await fixture()
 try{
  await deniedMigration(db)
  await db.exec("insert into auth.users values('"+ownerId+"',clock_timestamp(),null,false,null);insert into private.matching_account_state values('"+ownerId+"',null,null,false);insert into private.safety_moderators values('"+ownerId+"',true,false);")
  await db.exec("insert into auth.users values('"+otherId+"',clock_timestamp(),null,false,null);insert into private.matching_account_state values('"+otherId+"',null,null,false);insert into private.safety_moderators values('"+otherId+"',true,false);")
  await deniedMigration(db)
  await db.exec("delete from private.safety_moderators where user_id='"+otherId+"';update private.matching_account_state set suspended_at=clock_timestamp() where user_id='"+ownerId+"';")
  await deniedMigration(db)
 }finally{await db.close()}
})

test('safety RPC migration grants exactly seven routines to authenticated only after one eligible moderator exists',{timeout:60000},async()=>{
 const db=await fixture()
 try{
  await db.exec("insert into auth.users values('"+ownerId+"',clock_timestamp(),null,false,null);insert into private.matching_account_state values('"+ownerId+"',null,null,false);insert into private.safety_moderators values('"+ownerId+"',true,false);")
  await db.exec(migration)
  for(const [name,args] of functions){
   const privileges=(await db.query("select has_function_privilege('authenticated',$1,'EXECUTE') as authenticated,has_function_privilege('anon',$1,'EXECUTE') as anon,has_function_privilege('service_role',$1,'EXECUTE') as service,coalesce((select bool_or(grantee=0) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) where privilege_type='EXECUTE'),false) as public from pg_proc p where p.oid=$1::regprocedure",['public.'+name+'('+args+')'])).rows[0]
   assert.equal(privileges.authenticated,true,name)
   assert.equal(privileges.anon,false,name)
   assert.equal(privileges.service,false,name)
   assert.equal(privileges.public,false,name)
   const catalog=(await db.query("select prosecdef,pg_get_userbyid(proowner) as owner,proconfig from pg_proc where oid=$1::regprocedure",['public.'+name+'('+args+')'])).rows[0]
   assert.equal(catalog.prosecdef,true,name)
   assert.equal(catalog.owner,'postgres',name)
   assert.deepEqual(catalog.proconfig,['search_path=""'],name)
  }
 }finally{await db.close()}
})
