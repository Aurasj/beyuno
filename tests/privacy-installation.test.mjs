import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {createHash} from 'node:crypto';import {preparePrivacyInstallation} from '../scripts/privacy-release/installation.mjs';import {privacyDatabase,source60,source61} from './fixtures/privacy-release-db.mjs';
test('guarded60/61 installers record exact sources atomically and verify independently',{skip:process.env.RUN_PRIVACY_RELEASE_SQL!=='1',timeout:60000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'beyuno-install-')),db=await privacyDatabase({stage:59});try{
 const r=await preparePrivacyInstallation(join(dir,'bundle')),m=JSON.parse(await readFile(r.root+'/manifest.json'));assert.equal(m.installable,false);for(const[p,h]of Object.entries(m.hashes))assert.equal(createHash('sha256').update(await readFile(r.root+'/'+p)).digest('hex'),h)
 const h=(await db.query("select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') as h from supabase_migrations.schema_migrations m where version<'20261104133748'")).rows[0].h,q=s=>"'"+s.replaceAll("'","''")+"'";
 const adapt=s=>s.replaceAll("current_database()<>'postgres'","current_database()<>'template1'").replaceAll('8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da',h);
 for(const [n,source,marker]of [[60,source60,'CONSENT60'],[61,source61,'PRIVACY61']]){
  const raw=await readFile(`${r.root}/${n}/install.sql`,'utf8');const install=adapt(raw.replace(q(source),'__EXACT_SOURCE_LITERAL__')).replace('__EXACT_SOURCE_LITERAL__',()=>q(source));const result=await db.exec(install);assert.ok(result.some(r=>r.rows?.some(r=>r.code===marker+'_COMMITTED')));
  const verify=adapt(await readFile(`${r.root}/${n}/90-verify-after${n}.sql`,'utf8'));assert.ok((await db.exec(verify)).some(r=>r.rows?.some(r=>r.code===marker+'_READONLY_VERIFIED'&&r.ledger===n)));
  assert.equal((await db.query('select count(*)::int as n from supabase_migrations.schema_migrations')).rows[0].n,n)
 }
 await assert.rejects(preparePrivacyInstallation(r.root),/OUTPUT_EXISTS/)
 }finally{await db.close();await rm(dir,{recursive:true})}
})
