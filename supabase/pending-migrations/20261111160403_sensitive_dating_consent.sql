-- Candidate 60: separate explicit preference consent. No backfill or activation.
begin;
set local statement_timeout='5s';
set local lock_timeout='2s';
select pg_advisory_xact_lock(2101,1);
-- Installation requires the exact, separately reviewed 59 prefix. No role LOGINs.
do $pre$ begin
 if session_user<>'postgres' or current_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null

 or current_database()<>'postgres' or current_setting('server_version_num')::int not between 170000 and 179999
 or (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m where version<'20261104133748') is distinct from '8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261104133748' and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='c58c5673e76c3de33bb7c9f7c4570865dd9087588c0db7b16b0bafa0c9685b0c')
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261110145543' and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='48235350e47c6b4013fc9f251706e54e1955f6ab2ebcd10a0686e98e7f0bd1dd')
 or exists(select 1 from storage.objects) or (select count(*) from storage.buckets)<>2
 or not exists(select 1 from storage.buckets where id='private-profile-photos' and not public and file_size_limit=5000000 and allowed_mime_types=array['image/jpeg'])
 or not exists(select 1 from storage.buckets where id='private-photo-quarantine' and not public and file_size_limit=2500028 and allowed_mime_types=array['application/octet-stream'])
 or not exists(select 1 from private.notification_config where singleton and not enabled)
 or (select count(*) from supabase_migrations.schema_migrations)<>59
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261110212246'
 and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='f7e8a020f0acde795c92779a88767b98800ddddd8b696b355f7d5b91c91376f0')
 or exists(select 1 from private.production_round_permits)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 or exists(select 1 from auth.users) then raise exception 'CONSENT60_BASELINE_REJECTED';end if;
end $pre$;

create table private.preference_consent_events (
 user_id uuid not null references auth.users(id) on delete restrict,
 revision bigint not null check(revision>0), request_id uuid not null,
 version text not null check(version='dating-preferences-consent-v1'),
 purpose text not null check(purpose='dating-preferences-matching'),
 notice_digest text not null check(notice_digest ~ '^[a-f0-9]{64}$'),
 action text not null check(action in('grant','withdraw')),
 session_id uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 primary key(user_id,revision),unique(user_id,request_id)
);
create table private.preference_withdrawal_reviews (
 user_id uuid primary key references auth.users(id) on delete restrict,
 requested_at timestamptz not null,review_due_at timestamptz not null,
 reason text not null default 'immutable_matching_evidence_requires_review',
 check(review_due_at>=requested_at)
);
alter table private.preference_consent_events enable row level security;
alter table private.preference_withdrawal_reviews enable row level security;
revoke all on private.preference_consent_events,private.preference_withdrawal_reviews from public,anon,authenticated,service_role;
create function private.preference_consent_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 raise exception using errcode='42501',message='Consent evidence is immutable';
end$$;
create trigger preference_consent_immutable before update or delete on private.preference_consent_events
 for each row execute function private.preference_consent_immutable();

create function private.preference_consent_notice() returns jsonb language sql immutable set search_path='' as $$
 select $notice${"version":"dating-preferences-consent-v1","purpose":"dating-preferences-matching","notice":{"en":{"title":"Your dating preferences are your choice","purpose":"Beyuno uses your selected preferred genders, age range and relationship intention, together with your profile gender, to evaluate compatibility and prepare daily matches. These preferences may reveal your sexual orientation.","choice":"I explicitly consent to Beyuno processing these dating preferences for compatibility and matching, including where they reveal my sexual orientation.","withdrawal":"You can refuse or withdraw here. Matching that needs these preferences will stop. Withdrawal removes your current preferences and withdraws automatic profile disclosure; it does not delete existing messages or evidence retained for a documented lawful purpose. It does not automatically end an existing conversation. Giving consent again will not restore old preferences or photo approvals.","separate":"This is separate from accepting the Terms, reading the Privacy Policy, automatic profile disclosure, photo approval and notifications. It does not authorize unrelated sensitive-data processing. Please do not add unnecessary sensitive information to your profile or messages."},"ro":{"title":"Preferințele de întâlnire sunt alegerea ta","purpose":"Beyuno folosește genurile preferate, intervalul de vârstă și intenția relațională selectate, împreună cu genul din profil, pentru evaluarea compatibilității și pregătirea potrivirilor zilnice. Aceste preferințe pot dezvălui orientarea sexuală.","choice":"Consimt explicit ca Beyuno să prelucreze aceste preferințe pentru compatibilitate și potrivire, inclusiv atunci când dezvăluie orientarea mea sexuală.","withdrawal":"Poți refuza sau retrage alegerea aici. Potrivirile care necesită aceste preferințe se opresc. Retragerea elimină preferințele curente și retrage divulgarea automată a profilului; nu șterge mesajele existente sau dovezile păstrate pentru un scop legal documentat. Nu închide automat o conversație existentă. Un nou acord nu restabilește preferințele vechi sau aprobările foto.","separate":"Alegerea este separată de acceptarea termenilor, citirea Politicii, divulgarea automată, aprobarea foto și notificări. Nu autorizează alte prelucrări sensibile. Nu include informații sensibile inutile în profil sau mesaje."}}}$notice$::jsonb
$$;
create function private.preference_consent_active(u uuid,before_time timestamptz default null) returns boolean
language sql volatile security definer set search_path='' as $$
 select coalesce((select e.action='grant' and e.version='dating-preferences-consent-v1'
 and e.purpose='dating-preferences-matching' and e.notice_digest=private.worker_hash(private.preference_consent_notice())
 and (before_time is null or e.recorded_at<before_time)
 from private.preference_consent_events e where e.user_id=u order by e.revision desc limit 1),false)
 and private.privacy_available(u)
$$;
-- Session ownership is checked against authoritative Auth sessions, not user metadata.
create function private.preference_consent_actor() returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();s uuid;begin
 s:=nullif(auth.jwt()->>'session_id','')::uuid;
 if s is null or not exists(select 1 from auth.sessions where id=s and user_id=u
 and (not_after is null or not_after>clock_timestamp())) then raise exception using errcode='42501',message='A current session is required';end if;
 return u;
end$$;
create function private.preference_consent_own() returns boolean language plpgsql security definer set search_path='' as $$begin
 return private.preference_consent_active(private.preference_consent_actor());
end$$;
create function public.get_dating_preference_consent() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.preference_consent_actor();e private.preference_consent_events;begin
 select * into e from private.preference_consent_events where user_id=u order by revision desc limit 1;
 return private.preference_consent_notice()||jsonb_build_object('notice_digest',private.worker_hash(private.preference_consent_notice()),
 'revision',coalesce(e.revision,0),'active',private.preference_consent_active(u),'action',e.action,'recorded_at',e.recorded_at);
end$$;
create function public.set_dating_preference_consent(p_action text,p_version text,p_notice_digest text,
 p_expected_revision bigint,p_request_id uuid,p_confirm boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid;last_event private.preference_consent_events;old_request private.preference_consent_events;r bigint;begin
 perform private.lifecycle_gate();u:=private.preference_consent_actor();
 if p_action is null or p_action not in('grant','withdraw') or p_expected_revision is null or p_expected_revision<0
 or p_request_id is null or p_confirm is distinct from true then raise exception using errcode='22023',message='Explicit separate choice required';end if;
 select * into old_request from private.preference_consent_events where user_id=u and request_id=p_request_id;
 if found then
 if old_request.action is distinct from p_action or old_request.version is distinct from p_version or old_request.notice_digest is distinct from p_notice_digest
 or old_request.revision<>p_expected_revision+1 then raise exception using errcode='22023',message='Request conflict';end if;
 -- An old receipt is never a new grant. Caller must read CURRENT status.
 return jsonb_build_object('recorded',true,'revision',old_request.revision);
 end if;
 select * into last_event from private.preference_consent_events where user_id=u order by revision desc limit 1;
 if coalesce(last_event.revision,0)<>p_expected_revision then raise exception using errcode='40001',message='Consent changed; reload';end if;
 if p_version is distinct from 'dating-preferences-consent-v1'
 or p_notice_digest is distinct from private.worker_hash(private.preference_consent_notice())
 then raise exception using errcode='22023',message='Review the current consent notice';end if;
 if p_action='grant' then
 if private.preference_consent_active(u) or not exists(select 1 from public.legal_acceptances a
 join public.legal_documents d on d.id=a.document_id where a.user_id=u and d.document_type='terms' and d.is_active)
 or not exists(select 1 from public.legal_documents where document_type='privacy' and is_active)
 then raise exception using errcode='42501',message='Current legal information and a new affirmative choice required';end if;
 end if;
 r:=coalesce(last_event.revision,0)+1;
 insert into private.preference_consent_events(user_id,revision,request_id,version,purpose,notice_digest,action,session_id)
 values(u,r,p_request_id,p_version,'dating-preferences-matching',p_notice_digest,p_action,(auth.jwt()->>'session_id')::uuid);
 if p_action='withdraw' then
 delete from public.dating_preferences where user_id=u;
 perform public.revoke_profile_disclosure_enrollment();
 insert into private.preference_withdrawal_reviews(user_id,requested_at,review_due_at)
 values(u,clock_timestamp(),clock_timestamp()+interval '30 days')
 on conflict(user_id) do update set requested_at=excluded.requested_at,review_due_at=excluded.review_due_at;
 end if;
 perform private.matching_capture_input(u);
 return jsonb_build_object('recorded',true,'revision',r);
end$$;

-- Preference writes are fenced to the exact consent revision seen by the caller.
create table private.preference_write_receipts (
 user_id uuid not null references auth.users(id) on delete restrict,request_id uuid not null,
 transaction_id text not null,consent_revision bigint not null check(consent_revision>0),request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 recorded_at timestamptz not null default clock_timestamp(),primary key(user_id,request_id)
);
alter table private.preference_write_receipts enable row level security;
revoke all on private.preference_write_receipts from public,anon,authenticated,service_role;
create trigger preference_write_immutable before update or delete on private.preference_write_receipts
 for each row execute function private.preference_consent_immutable();
create function public.save_dating_preferences(p_preferences jsonb,p_consent_revision bigint,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid;prior private.preference_write_receipts;h text;current_revision bigint;genders text[];begin
 perform private.lifecycle_gate();u:=private.preference_consent_actor();
 if p_request_id is null or p_consent_revision is null or p_consent_revision<=0 or p_preferences is null
 or jsonb_typeof(p_preferences)<>'object' or not(p_preferences ?& array['preferred_genders','min_age','max_age','relationship_intention'])
 or p_preferences-array['preferred_genders','min_age','max_age','relationship_intention']<>'{}'::jsonb
 or jsonb_typeof(p_preferences->'preferred_genders')<>'array' or jsonb_typeof(p_preferences->'min_age')<>'number'
 or jsonb_typeof(p_preferences->'max_age')<>'number' or jsonb_typeof(p_preferences->'relationship_intention')<>'string'
 then raise exception using errcode='22023',message='Exact preference fields and consent revision required';end if;
 h:=private.worker_hash(p_preferences);
 select * into prior from private.preference_write_receipts where user_id=u and request_id=p_request_id;
 if found then
 if prior.request_hash<>h or prior.consent_revision<>p_consent_revision then raise exception using errcode='22023',message='Request conflict';end if;
 return jsonb_build_object('saved',true,'consent_revision',prior.consent_revision); -- Never repeats an old write.
 end if;
 select revision into current_revision from private.preference_consent_events where user_id=u order by revision desc limit 1;
 if current_revision is distinct from p_consent_revision or not private.preference_consent_active(u) then
 raise exception using errcode='40001',message='Preference consent changed; reload';end if;
 select array_agg(value order by ord) into genders from jsonb_array_elements_text(p_preferences->'preferred_genders') with ordinality x(value,ord);
 insert into private.preference_write_receipts(user_id,request_id,transaction_id,consent_revision,request_hash) values(u,p_request_id,pg_current_xact_id()::text,p_consent_revision,h);
 insert into public.dating_preferences(user_id,preferred_genders,min_age,max_age,relationship_intention)
 values(u,genders,(p_preferences->>'min_age')::integer,(p_preferences->>'max_age')::integer,p_preferences->>'relationship_intention')
 on conflict(user_id) do update set preferred_genders=excluded.preferred_genders,min_age=excluded.min_age,max_age=excluded.max_age,relationship_intention=excluded.relationship_intention;
 -- Existing table constraints preserve every age/category/intention rule.
 return jsonb_build_object('saved',true,'consent_revision',p_consent_revision);
end$$;
revoke insert(user_id,preferred_genders,min_age,max_age,relationship_intention),
 update(preferred_genders,min_age,max_age,relationship_intention) on public.dating_preferences from authenticated;
revoke insert,update on public.dating_preferences from authenticated;
revoke all on function public.save_dating_preferences(jsonb,bigint,uuid) from public,anon,authenticated,service_role;
grant execute on function public.save_dating_preferences(jsonb,bigint,uuid) to authenticated;

-- Additive restrictive RLS; existing owner/session/deletion policies remain.
create policy sensitive_preferences_consent on public.dating_preferences as restrictive for all to authenticated
 using(private.preference_consent_own()) with check(private.preference_consent_own());
create function private.preference_consent_write_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();
 if not private.preference_consent_active(new.user_id) or new.user_id is distinct from private.preference_consent_actor()
 or not exists(select 1 from private.preference_write_receipts r where r.user_id=new.user_id and r.transaction_id=pg_current_xact_id()::text
 and r.consent_revision=(select revision from private.preference_consent_events where user_id=new.user_id order by revision desc limit 1)
 and r.request_hash=private.worker_hash(jsonb_build_object('preferred_genders',new.preferred_genders,'min_age',new.min_age,'max_age',new.max_age,'relationship_intention',new.relationship_intention)))
 then raise exception using errcode='42501',message='A current consent-fenced preference save is required';end if;
 return new;
end$$;
create trigger sensitive_preferences_consent before insert or update on public.dating_preferences
 for each row execute function private.preference_consent_write_guard();
create function private.preference_snapshot_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.cutoff_eligible and (tg_op='INSERT' or not old.cutoff_eligible) and not private.preference_consent_active(new.user_id,
 (select cutoff_at from private.matching_rounds where id=new.round_id)) then
 raise exception using errcode='42501',message='Pre-cutoff preference consent required';end if;return new;
end$$;
create trigger sensitive_snapshot_consent before insert or update on private.matching_round_participants
 for each row execute function private.preference_snapshot_guard();

-- Pinned in-place body patches preserve OIDs, owners, ACLs, security and all old predicates.
do $patch$
declare x record;body text;changed text;acl aclitem[];begin
 for x in select * from (values
 ('private.matching_current_facts(uuid)','b13a5d32cd012014d44d6dcf9a2808ee8e7e630bc82d584f1382a5c301785aa0','facts'),
 ('private.production_release_enabled()','7289592ee5fc68774088600221dea10d185f14984a38932d336d72142cd45395','round')
 ) t(signature,digest,mode) loop
 select prosrc,proacl into body,acl from pg_proc where oid=to_regprocedure(x.signature)
 and prosecdef and pg_get_userbyid(proowner)='postgres' and cardinality(proconfig)=1 and 'search_path=""'=any(proconfig);
 if body is null or encode(sha256(convert_to(body,'UTF8')),'hex')<>x.digest
 or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=to_regprocedure(x.signature) and a.grantee<>p.proowner)
 then raise exception 'CONSENT60_SOURCE_OR_SECURITY';end if;
 if x.mode='facts' then
 changed:=replace(body,'begin','begin if not private.preference_consent_active(u) then return jsonb_build_object(''restricted'',true,''profile_complete'',false,''preferences'',null,''enabled'',false,''confirmed'',false,''anonymous'',true);end if;');
 changed:=replace(changed,'return f;','return f||jsonb_build_object(''sensitive_consent_revision'',(select revision from private.preference_consent_events where user_id=u order by revision desc limit 1));');
 elsif x.mode='round' then
 changed:='select not exists(select 1 from private.production_round_permits p join private.matching_rounds r on r.round_date=p.round_date join private.matching_round_participants a on a.round_id=r.id where p.round_date=(clock_timestamp() at time zone ''Europe/Bucharest'')::date and p.revoked_at is null and a.user_id=any(p.cohort) and a.cutoff_eligible and a.withdrawn_at is null and not private.preference_consent_active(a.user_id,r.cutoff_at)) and ('||body||')';
 else changed:='select private.preference_consent_active(u) and ('||body||')';end if;
 if changed=body then raise exception 'CONSENT60_PATCH_EMPTY';end if;
 execute replace(pg_get_functiondef(to_regprocedure(x.signature)),body,changed);
 if (select proacl is distinct from acl or prosrc is distinct from changed from pg_proc where oid=to_regprocedure(x.signature)) then raise exception 'CONSENT60_PATCH_UNCONFIRMED';end if;
 end loop;
end $patch$;
revoke all on function private.preference_consent_immutable(),private.preference_consent_notice(),private.preference_consent_active(uuid,timestamptz),
 private.preference_consent_actor(),private.preference_consent_own(),private.preference_consent_write_guard(),private.preference_snapshot_guard(),
 public.get_dating_preference_consent(),public.set_dating_preference_consent(text,text,text,bigint,uuid,boolean)
 from public,anon,authenticated,service_role;
grant execute on function private.preference_consent_own(),public.get_dating_preference_consent(),
 public.set_dating_preference_consent(text,text,text,bigint,uuid,boolean) to authenticated;
commit;
