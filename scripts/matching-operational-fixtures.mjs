// Fresh registered synthetic scopes only. No arbitrary developer identity input.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {createClient} from '@supabase/supabase-js'
import {loadEnv} from 'vite'
import {publicationFixture,owner,q,auth} from './matching-synthetic-publication-fixtures.mjs'
import {cleanupFixture,cleanupFixtureSql} from './matching-worker-fixtures.mjs'
import {checkLocalConfig} from './chat-local-fixture.mjs'
export {owner,q,auth}
export async function operationalFixture(count=4,{isolated=false}={}){
 const f=await publicationFixture({count,isolated,dailyFixed:true,cached:false,freezeSnapshot:false})
 try{
  f.scope=await owner(`select private.operational_register_test(${q(f.round)});`)
  f.date=await owner(`select round_date from private.matching_rounds where id=${q(f.round)};`)
  await setOperationalTime(f,'20:00')
  return f
 }catch(error){await cleanupFixture(f.round);throw error}
}
export async function setOperationalTime(f,time,{date=f.date,elapsed=false}={}){
 assert.match(date,/^\d{4}-\d{2}-\d{2}$/);assert.match(time,/^\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/)
 await owner(`select pg_advisory_xact_lock(2101,1);update private.operational_test_scopes set clock_at=(${q(date)}::date+time ${q(time)}) at time zone 'Europe/Bucharest',elapsed=${elapsed},clock_anchor=clock_timestamp() where id=${q(f.scope)};`)
 await owner(`select pg_advisory_xact_lock(2101,1);update private.synthetic_publication_scopes set test_now=(${q(date)}::date+time ${q(time)}) at time zone 'Europe/Bucharest',clock_mode=${q(elapsed?'elapsed':'controlled')},clock_anchor=clock_timestamp()
  where round_id=(select root_round from private.operational_test_scopes where id=${q(f.scope)});`)
}
export async function nextOperationalDay(f){
 const date=await owner(`select (max(r.round_date)+1)::text from private.operational_rounds o join private.matching_rounds r on r.id=o.round_id where o.scope_id=${q(f.scope)};`)
 await setOperationalTime(f,'19:50',{date})
 const round=await owner(`select private.operational_test_round(${q(f.scope)},${q(date)});`)
 return{...f,round,date}
}
export function operationalHistorySql(f,sql){
 // Existing fixture-only pattern: restore the source clock in the SAME gated transaction.
 return `do $body$ declare original text;begin perform pg_advisory_xact_lock(2101,1);
 select pg_get_functiondef('private.matching_history_now()'::regprocedure) into original;
 perform set_config('phase40.history_clock',(select private.operational_now(${q(f.round)})::text),true);
 execute $definition$create or replace function private.matching_history_now() returns timestamptz language sql volatile set search_path='' as $clock$select current_setting('phase40.history_clock')::timestamptz$clock$$definition$;
 execute ${q(sql)};execute original;end $body$;`
}
export const withOperationalHistory=(f,sql)=>owner(operationalHistorySql(f,sql))
export async function fixtureLogin(f,id){
 assert.ok(f.users.includes(id),'exact_fixture_member_required')
 const config=checkLocalConfig(loadEnv('development',process.cwd(),'VITE_')),password=`Aa1!${randomBytes(30).toString('base64url')}`
 await owner(`select private.synthetic_publication_provenance(${q(f.round)});
 update auth.users set updated_at=clock_timestamp(),instance_id='00000000-0000-0000-0000-000000000000',aud='authenticated',role='authenticated',
 encrypted_password=extensions.crypt(${q(password)},extensions.gen_salt('bf')),confirmation_token='',recovery_token='',email_change_token_new='',email_change='',email_change_token_current='',reauthentication_token='',
 raw_app_meta_data=jsonb_build_object('provider','email','providers',jsonb_build_array('email')) where id=${q(id)};
 insert into auth.identities(id,provider_id,user_id,identity_data,provider,created_at,updated_at)
 values(gen_random_uuid(),${q(id)},${q(id)},jsonb_build_object('sub',${q(id)},'email',${q(id+'@worker-fixture.invalid')}),'email',clock_timestamp(),clock_timestamp()) on conflict(provider_id,provider) do nothing;`)
 const client=createClient(config.url,config.key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
 const result=await client.auth.signInWithPassword({email:id+'@worker-fixture.invalid',password})
 assert.equal(result.error,null,'synthetic_login_failed');assert.equal(result.data.user?.id,id,'synthetic_identity_mismatch')
 return client
}
export function cleanupOperationalFixtureSql(f){
 return `do $body$ declare ids uuid[];rounds uuid[];begin
 perform private.lifecycle_gate();perform private.synthetic_publication_provenance(${q(f.round)});
 select s.fixture_users into ids from private.matching_shadow_scopes s join private.operational_test_scopes x on x.root_round=s.round_id where s.round_id=${q(f.round)} and x.id=${q(f.scope)};
 if ids is null then raise exception 'Exact operational scope required';end if;
 select array_agg(round_id) into rounds from private.operational_rounds where scope_id=${q(f.scope)};
 if exists(select 1 from private.conversations where (user_low=any(ids) or user_high=any(ids)) and not(user_low=any(ids) and user_high=any(ids)))
 or exists(select 1 from private.daily_matches where (user_low=any(ids) or user_high=any(ids)) and not(round_id=any(rounds)))
 or exists(select 1 from private.matching_round_consents where round_id=any(rounds) and not(user_id=any(ids)))
 or exists(select 1 from private.photo_assets where user_id=any(ids)) then raise exception 'Mixed fixture ownership denied';end if;
 perform private.messaging_cleanup_fixture(${q(f.round)});perform private.profile_disclosure_cleanup_fixture(${q(f.round)});
 delete from private.photo_approval_receipts where user_id=any(ids);
 delete from private.conversation_photo_approvals where user_id=any(ids);
 delete from private.operational_outcomes where round_id=any(rounds);
 if to_regclass('private.matching_worker_failures') is not null then
 delete from private.matching_worker_failures where round_id=any(rounds);end if;
 delete from private.operational_inputs where round_id=any(rounds);
 delete from private.operational_fairness_heads where user_id=any(ids);
 delete from private.operational_baselines where user_id=any(ids);
 if to_regclass('private.beta_admissions') is not null then
 delete from private.beta_admissions where user_id=any(ids) and scope_id=${q(f.scope)};end if;
 delete from private.lifecycle_receipts where actor_id=any(ids);
 delete from private.connections where user_low=any(ids) and user_high=any(ids);
 delete from private.match_votes where user_id=any(ids);
 delete from private.pair_history where user_low=any(ids) and user_high=any(ids);
 delete from private.published_assignments where round_id=any(rounds);
 delete from private.match_participants where round_id=any(rounds);
 delete from private.daily_matches where round_id=any(rounds);
 delete from private.conversations where user_low=any(ids) and user_high=any(ids);
 delete from private.operational_releases where round_id=any(rounds);
 delete from private.operational_rounds where scope_id=${q(f.scope)};
 delete from private.operational_test_scopes where id=${q(f.scope)};
 delete from private.matching_events where round_id=any(rounds);
 -- Reuse the original provenance-checked Auth cascade, which removes immutable
 -- own consent rows only as part of deleting these exact synthetic accounts.
 -- Keep both cleanup stages in THIS gated transaction: no partially removed scope.
 execute ${q(cleanupFixtureSql(f.round).replaceAll('$body$','$base_cleanup$'))};
 delete from private.matching_rounds where id=any(rounds) and id<>${q(f.round)};
 end $body$;`
}
export async function cleanupOperationalFixture(f){await owner(cleanupOperationalFixtureSql(f))}
export const operationalMembers=f=>owner(`select coalesce(jsonb_agg(jsonb_build_object('match',id,'conversation',conversation_id,'low',user_low,'high',user_high,'a',published_at,'e',expires_at) order by user_low),'[]') from private.daily_matches where round_id=${q(f.round)};`).then(JSON.parse)
