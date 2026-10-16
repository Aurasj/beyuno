-- Runs ONLY inside the migration rollback rehearsal. No retained identities.
do $test$
declare root uuid:=gen_random_uuid();sid uuid;users uuid[];u uuid;a uuid;b uuid;d date;
 started timestamptz:=clock_timestamp();original text;notice jsonb;claim jsonb;result jsonb;receipt jsonb;
 worker uuid:=gen_random_uuid();request uuid:=gen_random_uuid();cid uuid;
begin
 select pg_get_functiondef('private.matching_history_now()'::regprocedure) into original;
 select greatest((clock_timestamp() at time zone 'Europe/Bucharest')::date+1,coalesce(max(round_date)+1,current_date+1)) into d from private.matching_rounds;
 perform set_config('phase40.rehearsal_time',((d+time '19:50') at time zone 'Europe/Bucharest')::text,true);
 execute $definition$create or replace function private.matching_history_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('phase40.rehearsal_time')::timestamptz$clock$$definition$;
 select array_agg(id order by id) into users from (select gen_random_uuid() id from generate_series(1,2)) x;
 a:=users[1];b:=users[2];
 foreach u in array users loop
  insert into auth.users(id,email,created_at,email_confirmed_at,is_anonymous,raw_user_meta_data)
   values(u,u::text||'@worker-fixture.invalid',clock_timestamp(),clock_timestamp(),false,
   jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',(select version from public.legal_documents where document_type='terms' and is_active)));
  update public.profiles set first_name='Synthetic',gender='non_binary',city='Fixture',onboarding_completed_at=clock_timestamp() where id=u;
  insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention) values(u,array['non_binary'],18,100,'figuring_out');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  execute 'set local role authenticated';notice:=public.get_profile_disclosure_notice();
  perform public.enroll_profile_disclosure(notice->>'notice_version',(notice->>'token')::uuid,0,gen_random_uuid(),true);
  perform public.start_matching(0,gen_random_uuid(),'second-chances-v1');execute 'reset role';
 end loop;
 execute original;
 insert into private.matching_rounds(id,round_date,policy_version,deadline_policy) values(root,d,'phase-2.2-shadow','daily-fixed-expiration-v2');
 insert into private.matching_shadow_scopes(round_id,fixture_users,fixture_started_at,simulated_at,baseline)
  values(root,users,started,(d+time '19:50') at time zone 'Europe/Bucharest','new_synthetic_zero');
 insert into private.synthetic_publication_scopes(round_id,solver_digest,test_now,clock_mode)
  values(root,repeat('a',64),(d+time '20:00') at time zone 'Europe/Bucharest','controlled');
 sid:=private.operational_register_test(root);
 update private.operational_test_scopes set clock_at=(d+time '20:00') at time zone 'Europe/Bucharest' where id=sid;
 execute 'set local role matching_contract_worker';
 claim:=private.operational_claim(root,worker,repeat('a',64));
 if (claim->>'payload_text')::jsonb->>'eligible_count'<>'2' then raise exception 'smoke_eligibility_failed';end if;
 result:=jsonb_build_object('pairs',jsonb_build_array(jsonb_build_array(a,b)),'waitingDaysServed',0,'recentMatchesServed',0,'scarcityScore',2);
 perform private.operational_store(root,worker,(claim->>'generation')::bigint,(claim->>'fence')::bigint,request,result);
 receipt:=private.operational_publish(root,worker,(claim->>'generation')::bigint,(claim->>'fence')::bigint,request);
 if receipt->>'pair_count'<>'1' then raise exception 'smoke_publication_failed';end if;
 if private.operational_publish(root,worker,(claim->>'generation')::bigint,(claim->>'fence')::bigint,request)<>receipt then raise exception 'smoke_retry_failed';end if;
 perform private.operational_reconcile(root);execute 'reset role';
 select conversation_id into cid from private.daily_matches where round_id=root;
 foreach u in array users loop
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);execute 'set local role authenticated';
  if public.get_conversation_summary(cid)->>'kind'<>'temporary' then raise exception 'smoke_summary_failed';end if;
  perform public.send_message(cid,'Synthetic message',gen_random_uuid());
  perform public.set_conversation_decision(cid,'keep',0,gen_random_uuid());
  if (public.get_conversation_photo_approval(cid)->>'access')::boolean then raise exception 'smoke_photo_failed';end if;
  execute 'reset role';
 end loop;
 update private.operational_test_scopes set clock_at=((d+1)+time '20:00') at time zone 'Europe/Bucharest' where id=sid;
 execute 'set local role matching_contract_worker';perform private.operational_finalize(root);execute 'reset role';
 if (select count(*) from private.connections where conversation_id=cid)<>1 then raise exception 'smoke_connection_failed';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);execute 'set local role authenticated';
 perform public.end_conversation_connection(cid,true,gen_random_uuid());execute 'reset role';
 if not exists(select 1 from private.conversations where id=cid and state='closed') then raise exception 'smoke_end_failed';end if;
end $test$;
set constraints all immediate;
