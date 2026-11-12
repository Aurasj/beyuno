import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {prepareManagedPhotoInstallation} from '../scripts/managed-photo/installation.mjs'
import {managedDatabase,candidate,source} from './fixtures/managed-photo-db.mjs'
import {approvedBackendLedgers} from '../scripts/serverless/ledger.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex')
async function prefix(db){for(const [version,name,digest]of approvedBackendLedgers().find(p=>p.length===62)){
 if(!digest)continue
 let bytes;for(const dir of ['supabase/migrations','supabase/pending-migrations'])try{bytes=await readFile(dir+'/'+version+'_'+name+'.sql','utf8');break}catch{}
 assert.equal(hash(bytes),digest,version)
 await db.query('update supabase_migrations.schema_migrations set statements=array[$1] where version=$2',[bytes,version])
}}
test('63 installation is atomic, source pinned, preserves the original prefix and refuses replay',{timeout:60000},async()=>{
 const temp=await mkdtemp(resolve('.local/beta-readiness/managed63-install-test-'));let db
 try{
  const built=await prepareManagedPhotoInstallation(join(temp,'bundle')),m=JSON.parse(await readFile(join(built.root,'manifest.json')))
  assert.equal(m.installable,false);assert.deepEqual(m.order,[59,60,61,62,63]);assert.equal(hash(await readFile(join(built.root,'manifest.json'))),built.manifestSha256)
  for(const [p,h]of Object.entries(m.hashes))assert.equal(hash(await readFile(join(built.root,p))),h,p)
  const sql=(await readFile(join(built.root,'63/install.sql'),'utf8')).replaceAll("current_database()<>'postgres'","current_database()<>'template1'")
  db=await managedDatabase({install:false});await prefix(db)
  const before=(await db.query('select * from supabase_migrations.schema_migrations order by version')).rows
  const oldOids=(await db.query("select oid::text,proacl::text from pg_proc where oid='public.request_my_account_deletion(text,text)'::regprocedure")).rows
  await db.exec(sql)
  const after=(await db.query('select * from supabase_migrations.schema_migrations order by version')).rows
  assert.deepEqual(after.slice(0,62),before);assert.equal(after.length,63);assert.deepEqual(after.at(-1).statements,[source]);assert.equal(after.at(-1).version,candidate.version)
  assert.deepEqual((await db.query("select oid::text,proacl::text from pg_proc where oid='public.request_my_account_deletion(text,text)'::regprocedure")).rows,oldOids)
  await assert.rejects(db.exec(sql));await db.exec('rollback')
  assert.equal((await db.query('select count(*)::int as n from supabase_migrations.schema_migrations')).rows[0].n,63)
  assert.equal((await db.query('select approved_at from private.managed_photo_policy')).rows[0].approved_at,null)
  await assert.rejects(prepareManagedPhotoInstallation(built.root),/OUTPUT_EXISTS/)
 }finally{await db?.close();await rm(temp,{recursive:true})}
})
