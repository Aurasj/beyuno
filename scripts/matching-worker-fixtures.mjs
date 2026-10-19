// Local owner-only fixture bootstrap/cleanup. Never a browser or worker RPC.
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { assertLocalDocker,psql,sqlLiteral as q } from './matching-worker-local-db.mjs'
export async function createFixture(count=4,{isolated=false,provisional=false}={}) {
  if(!Number.isInteger(count)||count<1||count>27)throw new Error('fixture_size')
  const users=Array.from({length:count},()=>randomUUID()),round=randomUUID()
  await psql(`do $body$ declare original text; d date; started timestamptz:=clock_timestamp(); u uuid; notice jsonb;
   begin
    perform pg_advisory_xact_lock(2101,1);
    select pg_get_functiondef('private.matching_history_now()'::regprocedure) into original;
    select greatest((clock_timestamp() at time zone 'Europe/Bucharest')::date+1,coalesce(max(round_date)+1,current_date+1)) into d from private.matching_rounds;
    perform set_config('test.worker_history_clock',((d+time '19:50') at time zone 'Europe/Bucharest')::text,true);
    execute $definition$create or replace function private.matching_history_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('test.worker_history_clock')::timestamptz$clock$$definition$;
    foreach u in array array[${users.map(u=>q(u)+'::uuid').join(',')}] loop
     insert into auth.users(id,email,created_at,email_confirmed_at,is_anonymous,raw_user_meta_data)
      values(u,u::text||'@worker-fixture.invalid',clock_timestamp(),clock_timestamp(),false,
       jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version',
        (select version from public.legal_documents where document_type='terms' and is_active)));
     update public.profiles set first_name='Synthetic',gender='non_binary',city='Fixture',onboarding_completed_at=clock_timestamp() where id=u;
     insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention)
      values(u,array[${q(isolated?'man':'non_binary')}],18,100,'figuring_out');
     perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
     execute 'set local role authenticated';
     -- New fixture accounts explicitly acknowledge the SAME served notice as
     -- members, before their matching snapshot. Never applies to legacy users.
     if to_regprocedure('public.get_profile_disclosure_notice()') is not null then
      notice:=public.get_profile_disclosure_notice();
      perform public.enroll_profile_disclosure(notice->>'notice_version',(notice->>'token')::uuid,0,gen_random_uuid(),true);
     end if;
     perform public.start_matching(0,gen_random_uuid(),'second-chances-v1');
     execute 'reset role';
    end loop;
    insert into private.matching_rounds(id,round_date,policy_version) values(${q(round)},d,'phase-2.2-shadow');
    insert into private.matching_shadow_scopes(round_id,fixture_users,fixture_started_at,simulated_at,baseline)
     values(${q(round)},array[${users.map(u=>q(u)+'::uuid').join(',')}],started,(d+time '${provisional?'19:50':'20:00'}') at time zone 'Europe/Bucharest','new_synthetic_zero');
    ${provisional?'':`perform set_config('test.worker_history_clock',((d+time '19:55') at time zone 'Europe/Bucharest')::text,true);
    perform private.matching_prepare_registered_shadow(${q(round)},1);`}
    execute original;
   end $body$;`,{role:null})
  return {round,users}
}
export function cleanupFixtureSql(round) {
  return `do $body$ declare fixture_user_ids uuid[]; related uuid[];
   begin
    perform pg_advisory_xact_lock(2101,1);
    select fixture_users into fixture_user_ids from private.matching_shadow_scopes where round_id=${q(round)} for update;
    if fixture_user_ids is null then raise exception 'Unknown fixture'; end if;
    if exists(select 1 from auth.users a join private.matching_shadow_scopes s on s.round_id=${q(round)}
     where a.id=any(fixture_user_ids) and (a.created_at is null or a.created_at<s.fixture_started_at)) then raise exception 'Fixture provenance mismatch'; end if;
    if exists(select 1 from private.conversations where (user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids))
      and not(user_low=any(fixture_user_ids) and user_high=any(fixture_user_ids))) then raise exception 'Mixed relationship scope cannot be cleaned';end if;
    if exists(select 1 from private.matching_round_participants where round_id=${q(round)} and not(user_id=any(fixture_user_ids))) then raise exception 'Mixed snapshot scope cannot be cleaned';end if;
    -- Disclosure teardown must retain the strict publication/fixture registry.
    if to_regclass('private.profile_disclosure_enrollments') is not null then
     perform private.profile_disclosure_cleanup_fixture(${q(round)});
    end if;
    -- Messaging teardown must retain the registry until provenance is checked.
    if to_regclass('private.messages') is not null then
     perform private.messaging_cleanup_fixture(${q(round)});
    end if;
    -- Remove publication identity and lifecycle rows in this SAME transaction.
    -- Never expose a managed conversation through the old fixture fallback while
    -- a separate cleanup transaction is pending. Older schema versions skip this.
    if to_regclass('private.synthetic_publications') is not null then
     if exists(select 1 from private.synthetic_publication_scopes where round_id=${q(round)}) then
      perform private.synthetic_publication_provenance(${q(round)});
     end if;
     delete from private.synthetic_publications where round_id=${q(round)};
     delete from private.synthetic_publication_scopes where round_id=${q(round)};
    end if;
    select array_agg(distinct round_id) into related from private.daily_matches where user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids);
    delete from private.lifecycle_receipts where actor_id=any(fixture_user_ids);
    delete from private.connections where user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids);
    delete from private.match_votes where match_id in(select id from private.daily_matches where user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids));
    delete from private.pair_history where user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids);
    delete from private.published_assignments where match_id in(select id from private.daily_matches where user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids));
    delete from private.match_participants where match_id in(select id from private.daily_matches where user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids));
    delete from private.daily_matches where user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids);
    delete from private.conversations where user_low=any(fixture_user_ids) or user_high=any(fixture_user_ids);
    delete from private.matching_release_receipts where round_id=any(related) or round_id=${q(round)};
    delete from private.matching_shadow_proposals where round_id=${q(round)};
    delete from private.matching_shadow_inputs where round_id=${q(round)};
    delete from private.matching_precomputations where round_id=${q(round)};
    delete from private.matching_shadow_scopes where round_id=${q(round)};
    delete from private.matching_events where round_id=${q(round)};
    delete from private.matching_operations where round_id=${q(round)};
    -- Only this proven registered synthetic cohort may have snapshot rows.
    -- Owner-only removal
    -- of this synthetic round's snapshot is transactional under an exclusive table
    -- lock; the immutability trigger is restored BEFORE COMMIT, never exposed off.
    alter table private.matching_round_participants disable trigger matching_snapshot_frozen;
    delete from private.matching_round_participants where round_id=${q(round)};
    alter table private.matching_round_participants enable trigger matching_snapshot_frozen;
    delete from auth.users where id=any(fixture_user_ids);
    delete from private.matching_rounds where id=${q(round)} or id=any(related);
    if exists(select 1 from auth.users where id=any(fixture_user_ids)) then raise exception 'Fixture cleanup failed'; end if;
   end $body$;`
}
export async function cleanupFixture(round) {
  await psql(cleanupFixtureSql(round),{role:null})
}
async function main() {
  const [mode,command,id,...extra]=process.argv.slice(2)
  if(mode!=='--synthetic-shadow'||extra.length)throw new Error('explicit_shadow_command_required')
  assertLocalDocker()
  if(command==='create'&&id===undefined){const f=await createFixture();console.log(JSON.stringify({round_id:f.round,synthetic_users:f.users.length}))}
  else if(command==='cleanup'&&/^[-0-9a-f]{36}$/.test(id??'')){await cleanupFixture(id);console.log('Synthetic fixture removed.')}
  else throw new Error('invalid_fixture_command')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error('Local synthetic fixture operation failed safely.');process.exitCode=1})
