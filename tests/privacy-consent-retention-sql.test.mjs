// Real isolated PostgreSQL17/WASM; no Cloud or protected local runtime.
import test from 'node:test'
import assert from 'node:assert/strict'
import {privacyDatabase,seedPerson,actor,owner,choice,id,source60,source61} from './fixtures/privacy-release-db.mjs'
test('candidate60 explicit consent and61 bounded retention in isolated PostgreSQL',{skip:process.env.RUN_PRIVACY_RELEASE_SQL!=='1',timeout:60000},async t=>{
 const db=await privacyDatabase()
 const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0]
 const status=()=>scalar('select public.get_dating_preference_consent()')
 const run=(name,fn)=>t.test(name,async()=>{await owner(db);await db.exec('begin');try{await fn()}finally{await db.exec('rollback');await owner(db)}})
 const denied=async(fn,code='42501')=>{await db.exec('savepoint refusal');await assert.rejects(fn,e=>e.code===code);await db.exec('rollback to refusal')}
 const approve=async()=>{await owner(db);await db.query("select private.approve_retention_policy((select private.worker_hash(policy) from private.retention_policy),$1,'owner-approved-retention-policy-v1')",[id(999)])}
 const pref=()=>db.query("insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention) values($1,array['man'],18,40,'long_term')",[id(1)])
 const savePreferences=async(revision=1,request=401)=>db.query('select public.save_dating_preferences($1,$2,$3)',[{preferred_genders:['man'],min_age:18,max_age:40,relationship_intention:'long_term'},revision,id(request)])
 async function closedConversation(n=500,days=31){await db.query("insert into private.conversations values($1,$2,$3,'closed',clock_timestamp()-($4||' days')::interval)",[id(n),id(1),id(2),days]);return id(n)}
 async function report(n=600,days=91,description='Sensitive report text'){await db.query("insert into private.safety_reports(id,reporter_id,target_id,conversation_id,reason,description,status,resolved_at) values($1,$2,$3,$4,'privacy',$5,'resolved',clock_timestamp()-($6||' days')::interval)",[id(n),id(1),id(2),id(500),description,days]);return id(n)}
 try{
  await run('installation is empty/inert and grants no direct table access',async()=>{
   assert.equal(await scalar('select count(*)::int from private.preference_consent_events'),0)
   assert.equal(await scalar('select approved_at is null from private.retention_policy'),true)
   assert.equal(await scalar('select production_enabled from private.operational_boundary'),false)
   assert.equal(await scalar('select private.production_release_enabled()'),false)
   for(const r of ['anon','authenticated','service_role','privacy_retention_backend'])for(const table of ['preference_consent_events','preference_write_receipts','preference_withdrawal_reviews','retention_policy','retention_receipts','retention_holds'])assert.equal(await scalar("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE')",[r,'private.'+table]),false)
   for(const r of ['anon','service_role'])assert.equal(await scalar("select has_function_privilege($1,'public.set_dating_preference_consent(text,text,text,bigint,uuid,boolean)','EXECUTE')",[r]),false)
   await denied(()=>db.exec('select private.run_bounded_retention()'))
  })
  await run('no consent, Terms acceptance and disclosure enrollment cannot save preferences',async()=>{
   await seedPerson(db);await actor(db);assert.equal((await status()).active,false)
   await denied(pref);assert.equal(await scalar('select count(*)::int from public.dating_preferences'),0)
   await denied(()=>db.exec("select private.preference_consent_active('00000000-0000-4000-8000-000000000001')"))
  })
  await run('explicit false, wrong notice, wrong purpose/version and missing legal information fail',async()=>{
   await seedPerson(db);await actor(db);const b=await status()
   for(const args of [['grant',b.version,b.notice_digest,0,id(300),false],['grant','old',b.notice_digest,0,id(300),true],['marketing',b.version,b.notice_digest,0,id(300),true],['grant',b.version,'0'.repeat(64),0,id(300),true]])await denied(()=>db.query('select public.set_dating_preference_consent($1,$2,$3,$4,$5,$6)',args),'22023')
   await owner(db);await db.exec('delete from public.legal_acceptances');await actor(db);await denied(()=>choice(db,'grant'));await owner(db);assert.equal(await scalar('select count(*)::int from private.preference_consent_events'),0)
  })
  await run('separate grant records exact purpose, version, notice, session and server time',async()=>{
   await seedPerson(db);await actor(db);const b=await status();await choice(db,'grant');assert.equal((await status()).active,true);await savePreferences();await owner(db)
   const row=(await db.query('select * from private.preference_consent_events')).rows[0]
   assert.equal(row.user_id,id(1));assert.equal(row.session_id,id(101));assert.equal(row.action,'grant');assert.equal(row.version,b.version);assert.equal(row.purpose,'dating-preferences-matching');assert.equal(row.notice_digest,b.notice_digest);assert.ok(row.recorded_at)
   assert.equal(await scalar('select count(*)::int from public.dating_preferences'),1)
  })
  await run('current-user ownership and authoritative session expiry remain mandatory',async()=>{
   await seedPerson(db);await actor(db);await choice(db,'grant');await owner(db);await db.exec("update auth.sessions set not_after=clock_timestamp()-interval '1 second'");await actor(db);await denied(status)
   await owner(db);await db.exec('delete from auth.sessions');await actor(db);await denied(()=>choice(db,'grant'))
  })
  await run('another user cannot supply consent, use a foreign session or access another preference row',async()=>{
   await seedPerson(db);await seedPerson(db,2);await actor(db);await choice(db,'grant');await savePreferences();await actor(db,2);await choice(db,'grant',303)
   assert.equal(await scalar('select count(*)::int from public.dating_preferences'),0);await denied(pref)
   await owner(db);await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id(1),session_id:id(102),role:'authenticated'})]);await db.exec('set role authenticated');await denied(status)
  })
  await run('withdrawal removes current data, revokes disclosure and cannot reactivate through an old receipt',async()=>{
   await seedPerson(db);await actor(db);const initial=await status();await choice(db,'grant',301);await savePreferences();await owner(db)
   await db.query("insert into private.profile_disclosure_enrollments values($1,null,1,'automatic-profile-disclosure-v1','profile-disclosure-notice-v2','informed_self',null)",[id(1)])
   assert.equal(await scalar('select private.profile_disclosure_active($1)',[id(1)]),true)
   await actor(db);await choice(db,'withdraw',302);assert.equal((await status()).active,false);await denied(pref)
   await db.query('select public.set_dating_preference_consent($1,$2,$3,0,$4,true)',['grant',initial.version,initial.notice_digest,id(301)])
   assert.equal((await status()).active,false);await owner(db)
   assert.equal(await scalar('select count(*)::int from public.dating_preferences'),0)
   assert.equal(await scalar('select revoked_at is not null from private.profile_disclosure_enrollments'),true)
   assert.equal(await scalar('select count(*)::int from private.preference_consent_events'),2)
   assert.equal(await scalar('select count(*)::int from private.preference_withdrawal_reviews'),1)
   assert.equal(await scalar('select private.disclosure_profile_eligible($1)',[id(1)]),true) // Own-profile/photo eligibility stays separate.
   assert.equal((await scalar('select private.matching_current_facts($1)',[id(1)])).preferences,null)
   await actor(db);await choice(db,'grant',303);assert.equal((await status()).active,true);await owner(db)
   assert.equal(await scalar('select private.profile_disclosure_active($1)',[id(1)]),false);assert.equal(await scalar('select count(*)::int from public.dating_preferences'),0)
  })
  await run('duplicate requests are idempotent and concurrent stale revisions cannot both grant',async()=>{
   await seedPerson(db);await actor(db);const b=await status(),args=['grant',b.version,b.notice_digest,0,id(301),true]
   await db.query('select public.set_dating_preference_consent($1,$2,$3,$4,$5,$6)',args);await db.query('select public.set_dating_preference_consent($1,$2,$3,$4,$5,$6)',args)
   await denied(()=>db.query('select public.set_dating_preference_consent($1,$2,$3,$4,$5,$6)',[...args.slice(0,4),id(302),true]),'40001')
   await denied(()=>db.query('select public.set_dating_preference_consent($1,$2,$3,$4,$5,$6)',['withdraw',...args.slice(1)]),'22023');await owner(db)
   assert.equal(await scalar('select count(*)::int from private.preference_consent_events'),1)
  })
  await run('late preference saves and old write receipts cannot restore data after withdrawal and regrant',async()=>{
   await seedPerson(db);await actor(db);await choice(db,'grant',301);await savePreferences(1,401)
   await choice(db,'withdraw',302);await choice(db,'grant',303)
   await savePreferences(1,401) // Original acknowledgement only.
   await denied(()=>savePreferences(1,402),'40001')
   assert.equal(await scalar('select count(*)::int from public.dating_preferences'),0)
   await denied(pref) // No raw browser write path, even with current consent.
   await savePreferences(3,403);assert.equal(await scalar('select count(*)::int from public.dating_preferences'),1)
   await owner(db);await denied(()=>db.exec('delete from private.preference_write_receipts'))
  })
  await run('consent is strictly before cutoff and unconsented snapshot admission fails',async()=>{
   await seedPerson(db);await actor(db);await choice(db,'grant');await owner(db)
   const at=await scalar('select recorded_at from private.preference_consent_events')
   assert.equal(await scalar('select private.preference_consent_active($1,$2)',[id(1),at]),false)
   assert.equal(await scalar("select private.preference_consent_active($1,$2::timestamptz+interval '1 microsecond')",[id(1),at]),true)
   await db.query("insert into private.matching_rounds values($1,$2,null,'scheduled')",[id(700),at])
   await denied(()=>db.query('insert into private.matching_round_participants values($1,$2,true,null,null)',[id(700),id(1)]))
  })
  await run('a nonparticipating friend without consent cannot block others, but an eligible revoked grant blocks publication',async()=>{
   for(let n=1;n<=3;n++){await seedPerson(db,n);if(n<=2){await actor(db,n);await choice(db,'grant',300+n);await owner(db)}}
   await db.exec("update private.beta_environment set clean_initialized=true")
   for(let n=1;n<=3;n++)await db.query('insert into private.beta_admissions values($1,null,null)',[id(n)])
   await db.query("insert into private.production_round_permits values('2030-01-15',$1,null)",[[id(1),id(2),id(3)]])
   await db.query("insert into private.matching_rounds values($1,'2030-01-15T17:55:00Z',null,'snapshot_ready','2030-01-15')",[id(700)])
   for(let n=1;n<=3;n++)await db.query('insert into private.matching_round_participants values($1,$2,$3,null,null)',[id(700),id(n),n<=2])
   // Only a test-copy clock in this disposable function; candidate/runtime clocks stay untouched.
   const def=(await db.query("select pg_get_functiondef('private.production_release_enabled()'::regprocedure) as def")).rows[0].def
   await db.exec(def.replace('FUNCTION private.production_release_enabled()', 'FUNCTION private.fixture_release_enabled()').replaceAll('clock_timestamp()',"timestamptz '2030-01-15T17:00:00Z'"))
   assert.equal(await scalar('select private.fixture_release_enabled()'),true)
   await actor(db,2);await choice(db,'withdraw',400);await owner(db)
   assert.equal(await scalar('select private.fixture_release_enabled()'),false)
  })
  await run('consent, messages, snapshot facts and safety evidence stay immutable',async()=>{
   await seedPerson(db);await seedPerson(db,2);await actor(db);await choice(db,'grant');await owner(db);await closedConversation()
   await db.query("insert into private.messages(conversation_id,sender_id,sequence,body,created_at,client_request_id) values($1,$2,1,'Evidence remains unchanged',clock_timestamp(),$3)",[id(500),id(1),id(801)])
   await db.query("insert into private.safety_audit(actor_id,subject_id,action,note) values($1,$2,'context','Protected evidence')",[id(1),id(2)])
   await denied(()=>db.exec("update private.preference_consent_events set action='withdraw'"));await denied(()=>db.exec('delete from private.preference_consent_events'))
   await denied(()=>db.exec("update private.messages set body='Rewritten'"));await denied(()=>db.exec('delete from private.messages'))
   await denied(()=>db.exec("update private.matching_input_versions set facts='{}'"));await denied(()=>db.exec('delete from private.matching_input_versions'))
   await denied(()=>db.exec("update private.safety_audit set note='Rewritten'"));await denied(()=>db.exec('delete from private.safety_audit'))
  })
  await run('deleted accounts and account tombstones invalidate active consent',async()=>{
   await seedPerson(db);await actor(db);await choice(db,'grant');await owner(db);await db.query('insert into private.account_deletions values($1)',[id(1)])
   assert.equal(await scalar('select private.preference_consent_active($1)',[id(1)]),false);await actor(db);await denied(status)
  })
  await run('retention deadlines do not process young records or protected synthetic scopes',async()=>{
   await seedPerson(db);await seedPerson(db,2);await closedConversation(500,29)
   await db.query("insert into auth.users(id,created_at) values($1,clock_timestamp()-interval '8 days'),($2,clock_timestamp()-interval '6 days'),($3,clock_timestamp()-interval '8 days')",[id(3),id(4),id(5)])
   await db.query('insert into private.matching_shadow_scopes values($1,$2)',[id(900),[id(5)]])
   const rows=(await db.query('select * from private.retention_due(50)')).rows;assert.deepEqual(rows.map(r=>[r.category,r.object_id]),[['unconfirmed_account',id(3)]])
   await denied(()=>db.exec('select private.retention_due(51)'),'22023')
  })
  await run('exact policy approval is required and cannot rewrite rules',async()=>{
   await denied(()=>db.query("select private.approve_retention_policy($1,$2,'owner-approved-retention-policy-v1')",['0'.repeat(64),id(999)]),'22023')
   await approve();await denied(()=>db.exec("update private.retention_policy set policy='{}'"));await denied(approve)
   await db.exec('set role authenticated');await denied(()=>db.exec('select private.run_bounded_retention(1)'));await db.exec('reset role')
  })
  await run('closed content and original fairness/snapshot evidence are never silently erased',async()=>{
   await seedPerson(db);await seedPerson(db,2);await closedConversation()
   await db.query("insert into private.messages(conversation_id,sender_id,sequence,body,created_at,client_request_id) values($1,$2,1,'Retained original',clock_timestamp(),$3)",[id(500),id(1),id(810)])
   await db.query("insert into private.matching_rounds values($1,clock_timestamp()-interval '32 days',clock_timestamp()-interval '31 days','completed')",[id(700)])
   await approve();const out=await scalar('select private.run_bounded_retention(50)');assert.equal(out.mutable_payloads_redacted,0);assert.equal(out.physical_erasure_proven,false);assert.equal(out.blocked_or_review_required,2)
   assert.equal(await scalar('select body from private.messages'),'Retained original');assert.equal(await scalar('select count(*)::int from private.matching_rounds'),1)
   assert.equal(await scalar('select count(*)::int from private.retention_receipts'),2);assert.equal((await scalar('select private.run_bounded_retention(50)')).processed,0)
  })
  await run('resolved report redaction obeys90-day boundary, is bounded and keeps immutable audit',async()=>{
   await seedPerson(db);await seedPerson(db,2);await closedConversation();await report(600,91);await report(601,89)
   await db.query("insert into private.safety_audit(report_id,action,note) values($1,'context','Required immutable evidence')",[id(600)]);await approve()
   // One global slot cannot process both the closed-content review and report.
   assert.equal((await scalar('select private.run_bounded_retention(1)')).processed,1)
   assert.equal((await scalar('select private.run_bounded_retention(1)')).processed,1)
   assert.equal(await scalar('select description from private.safety_reports where id=$1',[id(600)]),'')
   assert.equal(await scalar('select revision::int from private.safety_reports where id=$1',[id(600)]),2)
   assert.equal(await scalar('select description from private.safety_reports where id=$1',[id(601)]),'Sensitive report text')
   assert.equal(await scalar('select note from private.safety_audit'),'Required immutable evidence')
  })
  await run('active investigations, pending appeals and explicit holds prevent redaction',async()=>{
   await seedPerson(db);await seedPerson(db,2);await closedConversation();await report()
   await db.query("insert into private.safety_reports(reporter_id,target_id,conversation_id,reason,description) values($1,$2,$3,'harassment','Active case')",[id(1),id(2),id(500)]);await approve();await scalar('select private.run_bounded_retention(50)')
   assert.equal(await scalar('select description from private.safety_reports where id=$1',[id(600)]),'Sensitive report text');assert.equal(await scalar("select count(*)::int from private.retention_receipts where outcome='blocked_active_case'"),1)
   await db.query("select private.set_retention_hold('resolved_report',$1,'legal_claim',$2)",[id(600),'a'.repeat(64)]);assert.equal(await scalar('select cleared_at is null from private.retention_holds'),true)
   await denied(()=>db.exec('update private.retention_receipts set outcome=\'partial_redaction\''))
  })
  await run('explicit holds prevent otherwise-due text redaction and have immutable review evidence',async()=>{
   await seedPerson(db);await seedPerson(db,2);await closedConversation();await report();await approve()
   await db.query("select private.set_retention_hold('resolved_report',$1,'legal_claim',$2)",[id(600),'a'.repeat(64)])
   await scalar('select private.run_bounded_retention(50)')
   assert.equal(await scalar('select description from private.safety_reports where id=$1',[id(600)]),'Sensitive report text')
   assert.equal(await scalar("select count(*)::int from private.retention_receipts where outcome='blocked_hold'"),1)
   assert.equal(await scalar('select count(*)::int from private.retention_hold_events'),1)
   await denied(()=>db.exec('delete from private.retention_hold_events'))
   await db.query("select private.set_retention_hold('resolved_report',$1,'legal_claim',$2,true)",[id(600),'b'.repeat(64)])
   assert.equal(await scalar('select count(*)::int from private.retention_hold_events'),2)
  })
  await run('a pending appeal prevents180-day redaction even when the sanction expired long ago',async()=>{
   await seedPerson(db);await seedPerson(db,2);await closedConversation();await report(600,220);await db.query('insert into private.safety_moderators(user_id) values($1)',[id(1)])
   await db.query("insert into private.safety_sanctions(id,report_id,user_id,moderator_id,kind,started_at,expires_at,state) values($1,$2,$3,$4,'24h',clock_timestamp()-interval '222 days',clock_timestamp()-interval '221 days','expired')",[id(650),id(600),id(2),id(1)])
   await db.query("insert into private.safety_appeals(sanction_id,explanation,state) values($1,'Pending sensitive appeal','pending')",[id(650)])
   await approve();await scalar('select private.run_bounded_retention(50)');assert.equal(await scalar('select explanation from private.safety_appeals'),'Pending sensitive appeal')
  })
  await run('expired sanctioned cases redact only after180 days, never an active ban or pending appeal',async()=>{
   await seedPerson(db);await seedPerson(db,2);await closedConversation();await report(600,200)
   await db.query('insert into private.safety_moderators(user_id) values($1)',[id(1)])
   await db.query("insert into private.safety_sanctions(id,report_id,user_id,moderator_id,kind,started_at,expires_at,state) values($1,$2,$3,$4,'24h',clock_timestamp()-interval '202 days',clock_timestamp()-interval '201 days','expired')",[id(650),id(600),id(2),id(1)])
   await db.query("insert into private.safety_appeals(sanction_id,explanation,state,reviewed_at) values($1,'Sensitive appeal statement','uphold',clock_timestamp()-interval '190 days')",[id(650)])
   await approve();await scalar('select private.run_bounded_retention(50)');assert.equal(await scalar('select explanation from private.safety_appeals'),'[Redacted after approved retention period]')
   assert.equal(await scalar('select state from private.safety_sanctions'),'expired')
  })
  await run('source candidates do not weaken photo proof, immutable triggers, seals or schedule activation',async()=>{
   assert.doesNotMatch(source61,/disable trigger|drop trigger|delete from (?:auth|storage|private\.messages|private\.matching_|private\.safety_audit)|alter function private\.(?:messaging_record_guard|safety_immutable)/i)
   assert.doesNotMatch(source60+source61,/production_enabled\s*=\s*true|cron\.schedule|net\.http|alter role|create\s+role\s+\w+\s+login\b/i)
   assert.match(source61,/blocked_external_auth/);assert.match(source61,/blocked_immutable_evidence/)
   assert.equal(await scalar('select production_enabled from private.operational_boundary'),false)
  })
 }finally{await db.close()}
})
