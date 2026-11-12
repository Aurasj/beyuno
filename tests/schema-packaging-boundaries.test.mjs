import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,rm} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {transactionBody,sqlStatements,verifierBlock,beforeReadOnlyRollback,advanceVerifier} from '../scripts/schema-installation/sql-boundaries.mjs'
import {prepareManagedPhotoInstallation} from '../scripts/managed-photo/installation.mjs'

test('transaction extraction preserves opening comments and quoted SQL verbatim',()=>{
 const source="-- Candidate59. Source preparation only.\n/* outer /* nested */ comment */\nbegin;\ncreate function example() returns text language sql as $body$select 'begin; commit; $$;';$body$;\nselect E'quote\\\' ;', 'it''s ;', \"semi;colon\";\ncommit;\n-- trailing comment\n"
 const expected=source.replace('\nbegin;','\n').replace('\ncommit;','\n')
 assert.equal(transactionBody(source),expected)
 assert.ok(transactionBody(source).startsWith('-- Candidate59.'))
 assert.equal(sqlStatements(transactionBody(source)).length,2)
 // The old fixed-offset transformation must fail this regression.
 assert.notEqual(source.slice('begin;\n'.length,-'commit;\n'.length),expected)
})
test('malformed, additional or unterminated transaction boundaries fail closed',()=>{
 for(const source of ['-- begin;\nselect 1;commit;','begin;select 1;','begin;select 1;commit;select 2;','begin;begin;select 1;commit;','begin;select $$unterminated;commit;','begin;/* unterminated','begin;select 1','begin;select 1;rollback;','begin;savepoint unexpected;select 1;commit;'])assert.throws(()=>transactionBody(source),/SCHEMA_/)
})
test('verifier extraction and activity insertion use actual statement boundaries',()=>{
 const sql="begin isolation level repeatable read read only;\ndo $verify$ begin perform 'rollback; select ''FALSE''';end $verify$;\nselect 'EXACT_VERIFIED' as code;rollback;\n"
 assert.equal(verifierBlock(sql,'verify','EXACT_VERIFIED'),"do $verify$ begin perform 'rollback; select ''FALSE''';end $verify$;\n")
 assert.ok(beforeReadOnlyRollback(sql,'select 42;\n').endsWith('select 42;\nrollback;\n'))
 assert.throws(()=>verifierBlock(sql,'verify','WRONG'),/BOUNDARY/)
 assert.throws(()=>beforeReadOnlyRollback(sql.replace('read only','read write'),'select 1;'),/BOUNDARY/)
})
test('advancing a verifier preserves embedded predecessor SQL diagnostics',()=>{
 const source="begin;\nraise exception 'HISTORY62_BASELINE';\ncommit;\n",literal="'"+source.replaceAll("'","''")+"'"
 const sql="begin isolation level repeatable read read only;\ndo $verify$ begin\nif (select count(*) from supabase_migrations.schema_migrations)<>62 then raise exception 'HISTORY62_IDENTITY';end if;\nperform "+literal+";\nend $verify$;\nselect 'HISTORY62_READONLY_VERIFIED' as code,62 as ledger;rollback;\n"
 const after=advanceVerifier(sql,'HISTORY62','PMD63',62,63)
 assert.ok(after.includes(literal));assert.ok(after.includes("raise exception 'PMD63_IDENTITY'"));assert.ok(after.includes('schema_migrations)<>63'))
 assert.ok(!sql.replaceAll('HISTORY62','PMD63').includes(literal))
})
test('all five actual packaged installers embed unmodified bodies and source literals inside exactly one transaction',{timeout:90000},async()=>{
 const temp=await mkdtemp(resolve('.local/beta-readiness/schema-boundary-test-'))
 try{
  const {root}=await prepareManagedPhotoInstallation(join(temp,'candidate'))
  const cases=[
   [59,'59-62/59-61/59/059-20261110212246_matching_beta_release.sql','59-62/59-61/59/90-verify.sql','20261110212246_matching_beta_release.sql','RELEASE59'],
   [60,'59-62/59-61/60/install.sql','59-62/59-61/60/90-verify-after60.sql','20261111160403_sensitive_dating_consent.sql','CONSENT60'],
   [61,'59-62/59-61/61/install.sql','59-62/59-61/61/90-verify-after61.sql','20261111160404_bounded_privacy_retention.sql','PRIVACY61'],
   [62,'59-62/62/install.sql','59-62/62/90-verify.sql','20261111180235_bounded_history_erasure.sql','HISTORY62'],
   [63,'63/install.sql','63/90-verify.sql','20261111190358_provider_managed_photo_deletion.sql','PMD63'],
  ]
  for(const[n,installer,verifier,name,marker]of cases){
   const source=await readFile('supabase/pending-migrations/'+name,'utf8'),sql=await readFile(join(root,installer),'utf8'),verify=await readFile(join(root,verifier),'utf8')
   assert.ok(sql.includes(transactionBody(source)),String(n)+' verbatim body')
   assert.ok(sql.includes("array['"+source.replaceAll("'","''")+"']::text[]"),String(n)+' verbatim source ledger literal')
   const statements=sqlStatements(sql)
   assert.equal(statements[0].text.toLowerCase(),'begin;')
   assert.equal(statements.at(-2).text.toLowerCase(),'commit;')
   assert.equal(statements.at(-1).text,`select '${marker}_COMMITTED' as code;`)
   assert.equal(statements.filter(s=>/^(begin|commit|rollback)\b/i.test(s.text)).length,2)
   assert.ok(verifierBlock(verify,n===59?'release':'verify',marker+'_READONLY_VERIFIED'))
   assert.equal(sqlStatements(verify)[0].text.toLowerCase(),'begin isolation level repeatable read read only;')
   assert.equal(sqlStatements(verify).at(-1).text.toLowerCase(),'rollback;')
   assert.match(verify,new RegExp(n+' as ledger'))
   if(n===63){const predecessor=await readFile('supabase/pending-migrations/20261111180235_bounded_history_erasure.sql','utf8');assert.ok(verify.includes("array['"+predecessor.replaceAll("'","''")+"']::text[]"),'63 verifier preserves exact62 predecessor source')}
  }
 }finally{await rm(temp,{recursive:true})}
})
