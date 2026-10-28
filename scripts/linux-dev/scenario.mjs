// Fixed fictional cohort; never imported by the application. No caller-supplied users or SQL.
import assert from 'node:assert/strict'
import {randomUUID,randomBytes} from 'node:crypto'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
import {cleanupOperationalFixtureSql} from '../matching-operational-fixtures.mjs'

export const people=Object.freeze([
 {slot:'alex',name:'Alex',birth:'1995-04-12',gender:'man',city:'Brașov',bio:'Weekend trail walker, amateur bread baker, and collector of jazz records.',interests:['hiking','baking','music'],genders:['woman'],min:25,max:38,intention:'long_term'},
 {slot:'mira',name:'Mira',birth:'1997-08-19',gender:'woman',city:'Brașov',bio:'I sketch old buildings, cook for friends, and always pack a book for the train.',interests:['drawing','cooking','reading'],genders:['man'],min:26,max:36,intention:'long_term'},
 {slot:'sorin',name:'Sorin',birth:'1992-02-03',gender:'non_binary',city:'Cluj-Napoca',bio:'Board-game host and cycling enthusiast learning to grow balcony tomatoes.',interests:['board_games','cycling','gardening'],genders:['non_binary'],min:27,max:40,intention:'casual'},
 {slot:'dana',name:'Dana',birth:'1983-11-06',gender:'woman',city:'Sibiu',bio:'Museum afternoons, swimming before breakfast, and discovering tiny coffee shops.',interests:['museums','swimming','coffee'],genders:['woman'],min:40,max:55,intention:'casual'},
])
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const ids=s=>`array[${s.users.map(u=>q(u.id)+'::uuid').join(',')}]`
const strings=values=>`array[${values.map(q).join(',')}]::text[]`
export function newScenario(disclosure='all',{wallTime=false}={}) {
 assert.ok(['all','pair','none'].includes(disclosure),'disclosure_choice_required')
 return {schema:1,...(wallTime?{mode:'wall-time'}:{}),id:randomUUID(),root:randomUUID(),round:null,scope:null,date:null,status:'planned',identity:null,
  users:people.map((p,i)=>({slot:p.slot,id:randomUUID(),password:'Aa1!'+randomBytes(24).toString('base64url'),disclosure:disclosure==='all'||(disclosure==='pair'&&i<2)})),rounds:[],events:[]}
}
export function validateScenario(s) {
 assert.ok(s?.schema===1&&uuid(s.id)&&uuid(s.root),'scenario_record_rejected')
 assert.ok(s.mode===undefined||s.mode==='wall-time','scenario_mode_rejected')
 assert.ok(['planned','ready','prepared','published','finalized','cleaned','pending','uncertain'].includes(s.status),'scenario_status_rejected')
 assert.ok(Array.isArray(s.users)&&s.users.length===4&&new Set(s.users.map(u=>u.id)).size===4,'exact_new_cohort_required')
 s.users.forEach((u,i)=>assert.ok(u.slot===people[i].slot&&uuid(u.id)&&/^Aa1![A-Za-z0-9_-]{32}$/.test(u.password)&&typeof u.disclosure==='boolean','fixture_identity_rejected'))
 assert.ok(Array.isArray(s.rounds)&&new Set(s.rounds).size===s.rounds.length&&s.rounds.every(uuid),'round_identity_rejected')
 if(s.scope!==null)assert.ok(uuid(s.scope)&&uuid(s.round)&&s.rounds.includes(s.root)&&s.rounds.includes(s.round)&&/^\d{4}-\d{2}-\d{2}$/.test(s.date),'registered_scope_required')
 assert.ok(Array.isArray(s.events),'operation_history_required')
 return s
}
export const sealSql=`do $seal$ begin
 if session_user<>'postgres' or current_setting('role')<>'none'
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 or not exists(select 1 from pg_constraint where conrelid='private.operational_boundary'::regclass and contype='c' and pg_get_constraintdef(oid) ~ 'NOT production_enabled')
 then raise exception 'Local sealed owner environment required';end if;
 end $seal$;`
export function guardSql(s) {
 validateScenario(s);assert.ok(uuid(s.scope),'registered_scope_required')
 return `${sealSql}do $guard$ begin
 perform private.synthetic_publication_provenance(${q(s.root)});
 if not exists(select 1 from private.matching_shadow_scopes x join private.operational_test_scopes o on o.root_round=x.round_id
 where x.round_id=${q(s.root)} and o.id=${q(s.scope)} and x.fixture_users @> ${ids(s)} and x.fixture_users <@ ${ids(s)} and cardinality(x.fixture_users)=4)
 or not exists(select 1 from private.operational_rounds where round_id=${q(s.round)} and scope_id=${q(s.scope)} and mode='contract_test')
 or exists(select 1 from private.matching_shadow_scopes where round_id<>${q(s.root)} and fixture_users && ${ids(s)})
 or exists(select 1 from private.beta_admissions where user_id=any(${ids(s)}) and scope_id is distinct from ${q(s.scope)}::uuid)
 or exists(select 1 from private.operational_baselines where user_id=any(${ids(s)}) and (scope_id is distinct from ${q(s.scope)}::uuid or origin<>'verified_new_test_account'))
 or (select count(*) from private.operational_baselines where scope_id=${q(s.scope)})<>4
 or exists(select 1 from private.operational_baselines where scope_id=${q(s.scope)} and not(user_id=any(${ids(s)})))
 or exists(select 1 from private.operational_inputs i join private.operational_rounds o on o.round_id=i.round_id where o.scope_id=${q(s.scope)} and not(i.user_id=any(${ids(s)})))
 or exists(select 1 from private.operational_rounds where scope_id=${q(s.scope)} and not(round_id=any(array[${s.rounds.map(q).join(',')}]::uuid[])))
 or exists(select 1 from private.user_blocks where (blocker_id=any(${ids(s)}) or blocked_id=any(${ids(s)})) and not(blocker_id=any(${ids(s)}) and blocked_id=any(${ids(s)})))
 or exists(select 1 from private.connections where (user_low=any(${ids(s)}) or user_high=any(${ids(s)})) and not(user_low=any(${ids(s)}) and user_high=any(${ids(s)})))
 or exists(select 1 from private.pair_history where (user_low=any(${ids(s)}) or user_high=any(${ids(s)})) and not(user_low=any(${ids(s)}) and user_high=any(${ids(s)})))
 or exists(select 1 from private.daily_matches m left join private.operational_rounds o on o.round_id=m.round_id
 where (m.user_low=any(${ids(s)}) or m.user_high=any(${ids(s)}))
 and (not(m.user_low=any(${ids(s)}) and m.user_high=any(${ids(s)})) or o.scope_id is distinct from ${q(s.scope)}::uuid))
 then raise exception 'Exact scenario ownership required';end if;
 end $guard$;`
}
export function createSql(s,solver) {
 validateScenario(s);assert.equal(s.status,'pending');assert.match(solver,/^[a-f0-9]{64}$/)
 const wall=s.mode==='wall-time'
 return `${sealSql}do $create$ declare started timestamptz:=clock_timestamp();d date;notice jsonb;begin
 if exists(select 1 from auth.users where id=any(${ids(s)})) or exists(select 1 from private.matching_rounds where id=${q(s.root)}) then raise exception 'Fresh identities required';end if;
 ${wall?`select greatest(private.matching_next_round(started),coalesce(max(round_date)+1,private.matching_next_round(started))) into d from private.matching_rounds;
 if (select count(*) from supabase_migrations.schema_migrations)<>55
 or not exists(select 1 from private.notification_config where singleton and not enabled)
 then raise exception 'Wall-time local prerequisites required';end if;`:
 `select greatest((clock_timestamp() at time zone 'Europe/Bucharest')::date+2,coalesce(max(round_date)+1,current_date+2)) into d from private.matching_rounds;`}
 ${s.users.map((u,i)=>{const p=people[i];return `
 insert into auth.users(id,email,created_at,updated_at,email_confirmed_at,is_anonymous,instance_id,aud,role,encrypted_password,
 confirmation_token,recovery_token,email_change_token_new,email_change,email_change_token_current,reauthentication_token,raw_app_meta_data,raw_user_meta_data)
 values(${q(u.id)},${q(u.id+'@worker-fixture.invalid')},clock_timestamp(),clock_timestamp(),clock_timestamp(),false,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
 extensions.crypt(${q(u.password)},extensions.gen_salt('bf')),'','','','','','',
 jsonb_build_object('provider','email','providers',jsonb_build_array('email')),
 jsonb_build_object('birth_date',${q(p.birth)},'age_confirmed',true,'terms_accepted',true,'terms_version',
 (select version from public.legal_documents where document_type='terms' and is_active),'development_scenario',${q(s.id)}));
 insert into auth.identities(id,provider_id,user_id,identity_data,provider,created_at,updated_at)
 values(gen_random_uuid(),${q(u.id)},${q(u.id)},jsonb_build_object('sub',${q(u.id)},'email',${q(u.id+'@worker-fixture.invalid')}),'email',clock_timestamp(),clock_timestamp());
 perform set_config('request.jwt.claims',jsonb_build_object('sub',${q(u.id)},'role','authenticated')::text,true);
 execute 'set local role authenticated';
 update public.profiles set first_name=${q(p.name)},gender=${q(p.gender)},city=${q(p.city)},bio=${q(p.bio)} where id=${q(u.id)};
 perform public.complete_onboarding();
 insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention)
 values(${q(u.id)},${strings(p.genders)},${p.min},${p.max},${q(p.intention)});
 perform public.set_my_profile_interests(${strings(p.interests)},0);
 ${u.disclosure?`notice:=public.get_profile_disclosure_notice();perform public.enroll_profile_disclosure(notice->>'notice_version',(notice->>'token')::uuid,0,gen_random_uuid(),true);`:''}
 perform public.start_matching(0,gen_random_uuid(),'second-chances-v1');
 execute 'reset role';`}).join('\n')}
 insert into private.matching_rounds(id,round_date,policy_version,deadline_policy) values(${q(s.root)},d,'phase-2.2-shadow','daily-fixed-expiration-v2');
 insert into private.matching_shadow_scopes(round_id,fixture_users,fixture_started_at,simulated_at,baseline)
 values(${q(s.root)},${ids(s)},started,(d+time '19:50') at time zone 'Europe/Bucharest','new_synthetic_zero');
 insert into private.synthetic_publication_scopes(round_id,solver_digest,test_now,clock_mode${wall?',clock_anchor':''})
 values(${q(s.root)},${q(solver)},${wall?"started,'elapsed',started":"(d+time '19:50') at time zone 'Europe/Bucharest','controlled'"});
 perform private.synthetic_publication_provenance(${q(s.root)});
 perform private.operational_register_test(${q(s.root)});
 ${wall?`-- Initialize only the scope registered above; never change an existing scenario clock.
 update private.operational_test_scopes set clock_at=started,elapsed=true,clock_anchor=started where root_round=${q(s.root)};
 if clock_timestamp()>=(d+time '19:55') at time zone 'Europe/Bucharest' then raise exception 'Enrollment cutoff passed';end if;`:''}
 ${s.users.map(u=>`perform private.beta_admit_contract(${q(s.root)},${q(u.id)});`).join('\n')}
 ${wall?`if clock_timestamp()>=(d+time '19:55') at time zone 'Europe/Bucharest' then raise exception 'Enrollment cutoff passed';end if;`:''}
 end $create$;
 select jsonb_build_object('scope',o.scope_id,'round',r.id,'date',r.round_date) from private.operational_rounds o join private.matching_rounds r on r.id=o.round_id where r.id=${q(s.root)};`
}
// Repair proposal only; no CLI command or automatic repair. Owner approval is separate.
export function repairAuthUpdatedAtSql(s) {
 validateScenario(s)
 assert.ok(['ready','pending'].includes(s.status)&&s.round===s.root&&s.rounds.length===1,'unstarted_scenario_required')
 return `${guardSql(s)}do $repair$ declare before_rows jsonb;after_rows jsonb;begin
 -- Hold row locks before inspecting metadata or taking the preservation snapshot.
 perform 1 from auth.users where id=any(${ids(s)}) order by id for update;
 if exists(select 1 from private.operational_rounds where scope_id=${q(s.scope)} and state<>'new')
 or exists(select 1 from auth.users a where a.id=any(${ids(s)}) and
  (a.raw_user_meta_data->>'development_scenario' is distinct from ${q(s.id)} or a.created_at is null or not isfinite(a.created_at)
   or a.email_confirmed_at is null or a.instance_id is distinct from '00000000-0000-0000-0000-000000000000'::uuid
   or a.aud is distinct from 'authenticated' or a.role is distinct from 'authenticated' or a.is_sso_user is distinct from false
   or a.is_anonymous is distinct from false or a.encrypted_password is null or a.encrypted_password=''
   or a.confirmation_token is null or a.recovery_token is null or a.email_change_token_current is null or a.email_change_token_new is null
   or a.email_change is null or a.reauthentication_token is null or a.phone_change is null or a.phone_change_token is null or a.email_change_confirm_status is null))
 or exists(select 1 from unnest(${ids(s)}) u where
  (select count(*) from auth.identities i where i.user_id=u)<>1 or not exists(select 1 from auth.identities i
   where i.user_id=u and i.provider='email' and i.provider_id=u::text and i.identity_data->>'sub'=u::text
    and i.identity_data->>'email'=u::text||'@worker-fixture.invalid' and i.created_at is not null and i.updated_at is not null))
 then raise exception 'Expected unstarted synthetic Auth metadata required';end if;
 -- Never return Auth rows or credentials.
 select jsonb_agg(to_jsonb(a)-'updated_at' order by id) into before_rows from auth.users a where id=any(${ids(s)});
 update auth.users set updated_at=created_at where id=any(${ids(s)}) and updated_at is null;
 select jsonb_agg(to_jsonb(a)-'updated_at' order by id) into after_rows from auth.users a where id=any(${ids(s)});
 if before_rows is distinct from after_rows or (select count(*) from auth.users where id=any(${ids(s)}) and updated_at is not null)<>4 then
 raise exception 'Exact Auth timestamp repair not verified';end if;
 perform private.synthetic_publication_provenance(${q(s.root)});
 end $repair$;`
}
export function clockSql(s,expiry=false,cutoff=false) {
 assert.notEqual(s.mode,'wall-time','wall_time_clock_mutation_forbidden')
 const target=expiry?
 `(select private.round_deadline(${q(s.round)},planned_publish_at)+interval '1 second' from private.matching_rounds where id=${q(s.round)})`:
 `(select ${cutoff?'cutoff_at':'planned_publish_at'} from private.matching_rounds where id=${q(s.round)})`
 return `${guardSql(s)}do $clock$ declare target timestamptz:=${target};begin
 if target is null or private.operational_now(${q(s.root)})>target then raise exception 'Scenario clock cannot rewind';end if;
 update private.operational_test_scopes set clock_at=target,elapsed=false,clock_anchor=clock_timestamp() where id=${q(s.scope)};
 end $clock$;`
}
export function finalizeSql(s) {
 return `${clockSql(s,true)}select private.synthetic_finalize_one(id) from private.daily_matches where round_id=${q(s.round)} order by conversation_id;`
}
export function nextSql(s) {
 assert.notEqual(s.mode,'wall-time','wall_time_continuation_forbidden')
 return `${guardSql(s)}do $next$ declare d date;begin
 if exists(select 1 from private.operational_rounds where scope_id=${q(s.scope)} and state<>'completed') then raise exception 'Publish the previous round first';end if;
 select max(r.round_date)+1 into d from private.operational_rounds o join private.matching_rounds r on r.id=o.round_id where o.scope_id=${q(s.scope)};
 if private.operational_now(${q(s.root)})>(d+time '19:50') at time zone 'Europe/Bucharest' then raise exception 'Cannot rewind past a completed cutoff';end if;
 update private.operational_test_scopes set clock_at=(d+time '19:50') at time zone 'Europe/Bucharest',elapsed=false,clock_anchor=clock_timestamp() where id=${q(s.scope)};
 perform private.operational_test_round(${q(s.scope)},d);
 end $next$;
 select jsonb_build_object('scope',o.scope_id,'round',r.id,'date',r.round_date) from private.operational_rounds o join private.matching_rounds r on r.id=o.round_id where o.scope_id=${q(s.scope)} order by r.round_date desc limit 1;`
}
export function inspectSql(s) {
 return `${guardSql(s)}select jsonb_build_object('round',o.round_id,'state',o.state,'clock',private.operational_now(o.round_id),
 'payload',coalesce(o.payload,case when exists(select 1 from private.operational_inputs where round_id=o.round_id) then private.operational_payload(o.round_id) end),'result',o.result,'inputs',(select coalesce(jsonb_agg(jsonb_build_object('user',i.user_id,'cutoff_eligible',i.cutoff_eligible,
 'input_unchanged',i.input_version=h.version,'disclosure_active',private.profile_disclosure_active(i.user_id),'disclosure_unchanged',i.disclosure_revision=e.revision,
 'participating',p.enabled)),'[]') from private.operational_inputs i join private.matching_input_heads h on h.user_id=i.user_id
 left join private.matching_participation p on p.user_id=i.user_id left join private.profile_disclosure_enrollments e on e.user_id=i.user_id where i.round_id=o.round_id),
 'matches',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'conversation',m.conversation_id,'low',m.user_low,'high',m.user_high,'state',m.state,'expires',m.expires_at)),'[]') from private.daily_matches m where m.round_id=o.round_id),
 'outcomes',(select coalesce(jsonb_agg(jsonb_build_object('user',user_id,'outcome',outcome)),'[]') from private.operational_outcomes where round_id=o.round_id))
 from private.operational_rounds o where o.round_id=${q(s.round)};`
}
export function cleanupBlockersSql(s) {
 return `${guardSql(s)}select jsonb_build_object('photos',
 exists(select 1 from private.photo_accounts where user_id=any(${ids(s)})) or exists(select 1 from private.photo_assets where user_id=any(${ids(s)}))
 or exists(select 1 from private.photo_operations where user_id=any(${ids(s)}))
 or exists(select 1 from storage.objects t where coalesce(to_jsonb(t)->>'owner_id',to_jsonb(t)->>'owner')=any(${ids(s)}::text[])),
 'safety',exists(select 1 from private.safety_reports where reporter_id=any(${ids(s)}) or target_id=any(${ids(s)}))
 or exists(select 1 from private.safety_audit where actor_id=any(${ids(s)}) or subject_id=any(${ids(s)}))
 or exists(select 1 from private.safety_moderators where user_id=any(${ids(s)})),
 'browsers_or_sessions',exists(select 1 from auth.sessions where user_id=any(${ids(s)})));`
}
export function cleanupSql(s) {
 assert.notEqual(s.mode,'wall-time','wall_time_cleanup_forbidden')
 // Existing owner-only teardown retains all SQL provenance checks. No new deletion privilege.
 return `${guardSql(s)}${cleanupOperationalFixtureSql({round:s.root,scope:s.scope})}
 do $gone$ begin
 if exists(select 1 from auth.users where id=any(${ids(s)})) or exists(select 1 from auth.identities where user_id=any(${ids(s)}))
 or exists(select 1 from auth.sessions where user_id=any(${ids(s)})) or exists(select 1 from public.profiles where id=any(${ids(s)}))
 or exists(select 1 from private.matching_input_heads where user_id=any(${ids(s)}))
 or exists(select 1 from private.operational_test_scopes where id=${q(s.scope)})
 or exists(select 1 from private.matching_rounds where id=any(array[${s.rounds.map(q).join(',')}]::uuid[]))
 then raise exception 'Exact cleanup not verified';end if;end $gone$;`
}
