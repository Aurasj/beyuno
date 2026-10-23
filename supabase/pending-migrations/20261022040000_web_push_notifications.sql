-- Pending foundation only. No provider calls, account backfill, key installation,
-- production activation, historical migration changes or existing-row rewrites.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
select pg_advisory_xact_lock(2101,1);
do $pre$ begin
 if current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
 or current_database()<>'postgres' or current_setting('server_version_num')::int/10000<>17
 or (select count(*) from supabase_migrations.schema_migrations)<>54
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261022030000' and name='chat_realtime_notifications' and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='4a3de5c08dfe0ddcb5ff7130d7f7ba0b0609965518a24d1ab2b9f80063eaa3ce')
 or to_regprocedure('private.chat_notification_eligible(uuid,uuid,uuid)') is null
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 then raise exception 'P55_PREREQUISITES';end if;
end $pre$;
create role push_delivery_backend nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant push_delivery_backend to postgres;
grant usage on schema private to push_delivery_backend;
create table private.notification_config (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 public_key text check(public_key ~ '^B[A-Za-z0-9_-]{86}$'),
 application_origin text not null default 'http://localhost:5173'
 check(application_origin in('http://localhost:5173','https://beyuno.example.invalid','https://example.invalid')),
 installed_at timestamptz not null default clock_timestamp(),
 check(not enabled or public_key is not null)
);
insert into private.notification_config(singleton) values(true);
create table private.notification_preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false,dismissed boolean not null default false,
 enabled_since timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp()
);
create table private.push_subscriptions (
 id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null references auth.sessions(id) on delete cascade,
 endpoint text not null unique check(length(endpoint)<=2048 and endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com)/[^[:space:]#]+$'),
 p256dh text not null check(p256dh ~ '^B[A-Za-z0-9_-]{86}$'),auth_key text not null check(auth_key ~ '^[A-Za-z0-9_-]{22}$'),
 active boolean not null default true,created_at timestamptz not null default clock_timestamp()
);
create index push_subscriptions_recipient on private.push_subscriptions(user_id,session_id);
create table private.notification_view_leases (
 user_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null references auth.sessions(id) on delete cascade,
 tab_id uuid not null,conversation_id uuid not null references private.conversations(id) on delete cascade,
 expires_at timestamptz not null,primary key(session_id,tab_id)
);
create table private.notification_events (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 conversation_id uuid not null references private.conversations(id) on delete cascade,
 kind text not null check(kind in('match','message','expiry')),source_key text not null,
 occurred_at timestamptz not null,expires_at timestamptz not null,
 state text not null default 'pending' check(state in('pending','expanded','suppressed')),
 unique(kind,source_key,user_id),check(expires_at>occurred_at)
);
create index notification_events_pending on private.notification_events(occurred_at) where state='pending';
create table private.notification_message_windows (
 user_id uuid not null references auth.users(id) on delete cascade,
 conversation_id uuid not null references private.conversations(id) on delete cascade,
 event_id uuid not null references private.notification_events(id) on delete cascade,
 until_at timestamptz not null,primary key(user_id,conversation_id)
);
create table private.notification_deliveries (
 id uuid primary key default gen_random_uuid(),event_id uuid not null references private.notification_events(id) on delete cascade,
 subscription_id uuid not null references private.push_subscriptions(id) on delete cascade,
 state text not null default 'pending' check(state in('pending','leased','accepted','cancelled','failed','uncertain')),
 attempts int not null default 0 check(attempts between 0 and 4),next_at timestamptz not null default clock_timestamp(),
 lease uuid,leased_until timestamptz,unique(event_id,subscription_id)
);
create index notification_deliveries_due on private.notification_deliveries(next_at) where state='pending';
do $tables$ declare v_table text;begin
 foreach v_table in array array['notification_config','notification_preferences','push_subscriptions','notification_view_leases','notification_events','notification_message_windows','notification_deliveries'] loop
 execute format('alter table private.%I enable row level security',v_table);
 execute format('revoke all on private.%I from public,anon,authenticated,service_role,push_delivery_backend',v_table);
 end loop;
end $tables$;

-- A new VAPID key cannot silently take over existing device bindings.
create function private.push_config_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();
 if (new.public_key is distinct from old.public_key or new.application_origin is distinct from old.application_origin)
 and exists(select 1 from private.push_subscriptions) then raise exception 'P55_EXISTING_DEVICE_BINDINGS';end if;
 return new;
end$$;
create trigger push_config_guard before update on private.notification_config for each row execute function private.push_config_guard();

create function private.push_actor() returns uuid language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.matching_verified_user();v_session uuid;begin
 v_session:=nullif(auth.jwt()->>'session_id','')::uuid;
 if not exists(select 1 from auth.sessions s where s.id=v_session and s.user_id=v_user and (s.not_after is null or s.not_after>clock_timestamp()))
 or not exists(select 1 from public.profiles p where p.id=v_user and p.onboarding_completed_at is not null)
 then raise exception using errcode='42501',message='Notification session unavailable.';end if;
 return v_user;
end$$;
create function public.get_my_notifications() returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.push_actor();v_config private.notification_config;v_pref private.notification_preferences;begin
 select * into strict v_config from private.notification_config;
 select * into v_pref from private.notification_preferences p where p.user_id=v_user;
 return jsonb_build_object('available',v_config.enabled,'enabled',coalesce(v_pref.enabled,false),'dismissed',coalesce(v_pref.dismissed,false),
 'public_key',case when v_config.enabled then v_config.public_key end);
end$$;
create function public.set_my_notifications(p_enabled boolean default null,p_dismiss boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.push_actor();v_previous boolean;begin
 if p_enabled is true and not exists(select 1 from private.notification_config c where c.enabled) then raise exception 'P55_NOT_CONFIGURED';end if;
 select p.enabled into v_previous from private.notification_preferences p where p.user_id=v_user;
 insert into private.notification_preferences(user_id,enabled,dismissed) values(v_user,coalesce(p_enabled,false),p_dismiss)
 on conflict(user_id) do update set enabled=coalesce(p_enabled,notification_preferences.enabled),dismissed=notification_preferences.dismissed or p_dismiss,
 enabled_since=case when p_enabled is true and not notification_preferences.enabled then clock_timestamp() else notification_preferences.enabled_since end,updated_at=clock_timestamp();
 if p_enabled is false or (p_enabled is true and not coalesce(v_previous,false)) then
 update private.notification_events set state='suppressed' where user_id=v_user;
 update private.notification_deliveries d set state='cancelled' from private.notification_events e where e.id=d.event_id and e.user_id=v_user and d.state in('pending','leased');
 end if;
 return public.get_my_notifications();
end$$;
create function public.register_my_push(p_binding uuid,p_endpoint text,p_p256dh text,p_auth text) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.push_actor();v_session uuid:=(auth.jwt()->>'session_id')::uuid;begin
 if p_binding is null or not exists(select 1 from private.notification_config c where c.enabled)
 or ((select count(*) from private.push_subscriptions s where s.user_id=v_user)>=20 and not exists(select 1 from private.push_subscriptions s where s.id=p_binding and s.user_id=v_user)) then raise exception using errcode='42501',message='Subscription unavailable.';end if;
 if exists(select 1 from private.push_subscriptions s where (s.id=p_binding or s.endpoint=p_endpoint)
 and (s.id<>p_binding or s.user_id<>v_user or s.session_id<>v_session or s.endpoint<>p_endpoint or s.p256dh<>p_p256dh or s.auth_key<>p_auth))
 then raise exception using errcode='42501',message='Subscription ownership mismatch.';end if;
 insert into private.push_subscriptions(id,user_id,session_id,endpoint,p256dh,auth_key) values(p_binding,v_user,v_session,p_endpoint,p_p256dh,p_auth)
 on conflict(id) do nothing;
 return jsonb_build_object('binding',p_binding);
end$$;
create function public.revoke_my_push(p_binding uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.push_actor();begin
 delete from private.push_subscriptions s where s.id=p_binding and s.user_id=v_user and s.session_id=(auth.jwt()->>'session_id')::uuid;
 return true;
end$$;
create function public.touch_my_notification_view(p_conversation uuid,p_tab uuid,p_active boolean) returns boolean language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.push_actor();v_session uuid:=(auth.jwt()->>'session_id')::uuid;begin
 if p_tab is null or p_active is null then raise exception 'P55_VIEW_INPUT';end if;
 if not p_active then delete from private.notification_view_leases l where l.session_id=v_session and l.tab_id=p_tab;return true;end if;
 if not exists(select 1 from private.notification_config c where c.enabled)
 or not exists(select 1 from private.notification_preferences p where p.user_id=v_user and p.enabled) then
 delete from private.notification_view_leases l where l.session_id=v_session and l.tab_id=p_tab;return true;end if;
 if not private.chat_notification_eligible(p_conversation,v_user,v_session)
 or (select count(*) from private.notification_view_leases l where l.session_id=v_session and l.tab_id<>p_tab and l.expires_at>clock_timestamp())>=20
 then raise exception using errcode='42501',message='Conversation unavailable.';end if;
 insert into private.notification_view_leases(user_id,session_id,tab_id,conversation_id,expires_at) values(v_user,v_session,p_tab,p_conversation,clock_timestamp()+interval '45 seconds')
 on conflict(session_id,tab_id) do update set conversation_id=excluded.conversation_id,expires_at=excluded.expires_at;
 return true;
end$$;

create function private.push_intent(v_user uuid,v_conversation uuid,v_kind text,v_source text,v_at timestamptz,v_until timestamptz) returns void language plpgsql security definer set search_path='' as $$begin
 if not exists(select 1 from private.notification_config c where c.enabled)
 or not exists(select 1 from private.notification_preferences p where p.user_id=v_user and p.enabled and p.enabled_since<=v_at)
 or not private.privacy_available(v_user) or v_until<=clock_timestamp() then return;end if;
 insert into private.notification_events(user_id,conversation_id,kind,source_key,occurred_at,expires_at) values(v_user,v_conversation,v_kind,v_source,v_at,v_until) on conflict(kind,source_key,user_id) do nothing;
end$$;
create function private.push_message_event() returns trigger language plpgsql security definer set search_path='' as $$declare v_user uuid;begin
 select case when c.user_low=new.sender_id then c.user_high else c.user_low end into v_user from private.conversations c where c.id=new.conversation_id;
 perform private.push_intent(v_user,new.conversation_id,'message',new.id::text,clock_timestamp(),clock_timestamp()+interval '5 minutes');
 return null;
exception when others then raise warning 'P55_MESSAGE_INTENT_UNCONFIRMED';return null;end$$;
create trigger push_message_event after insert on private.messages for each row execute function private.push_message_event();
create function private.push_match_event() returns trigger language plpgsql security definer set search_path='' as $$declare v_match record;begin
 if new.state<>'completed' or old.state='completed' then return null;end if;
 for v_match in select m.* from private.daily_matches m where m.round_id=new.id and m.state='open' and m.release_id is not null loop
 perform private.push_intent(v_match.user_low,v_match.conversation_id,'match',v_match.release_id::text,clock_timestamp(),clock_timestamp()+interval '10 minutes');
 perform private.push_intent(v_match.user_high,v_match.conversation_id,'match',v_match.release_id::text,clock_timestamp(),clock_timestamp()+interval '10 minutes');
 end loop;return null;
exception when others then raise warning 'P55_MATCH_INTENT_UNCONFIRMED';return null;end$$;
create trigger push_match_event after update on private.matching_rounds for each row execute function private.push_match_event();

create function private.push_backend_guard() returns void language plpgsql security definer set search_path='' as $$begin
 if session_user<>'postgres' or current_setting('role')<>'push_delivery_backend' or auth.uid() is not null
 then raise exception using errcode='42501',message='Notification worker required.';end if;
 perform private.lifecycle_gate();
end$$;
create function private.push_ready() returns jsonb language plpgsql security definer set search_path='' as $$begin
 perform private.push_backend_guard();
 return (select jsonb_build_object('enabled',c.enabled,'public_key',c.public_key,'origin',c.application_origin) from private.notification_config c);
end$$;
create function private.push_tick() returns void language plpgsql security definer set search_path='' as $$
declare v_now timestamptz:=clock_timestamp();v_date date:=(v_now at time zone 'Europe/Bucharest')::date;v_due timestamptz;v_match record;begin
 perform private.push_backend_guard();
 v_due:=(v_date+time '18:00') at time zone 'Europe/Bucharest';
 -- Missed ticks catch up only until 18:30 and never after authoritative expiry.
 if v_now>=v_due and v_now<v_due+interval '30 minutes' then
 for v_match in select m.*,recipient.user_id as recipient_id from private.daily_matches m join private.conversations c on c.id=m.conversation_id
 cross join lateral unnest(array[m.user_low,m.user_high]) as recipient(user_id)
 join private.notification_preferences p on p.user_id=recipient.user_id and p.enabled and p.enabled_since<=v_due
 where c.kind='temporary' and c.state='active' and m.state='open' and m.published_at<=v_due and m.expires_at>v_now
 and not exists(select 1 from private.notification_events e where e.kind='expiry' and e.source_key=v_date::text||':'||m.id::text and e.user_id=recipient.user_id)
 order by m.id,recipient.user_id limit 256 loop
 perform private.push_intent(v_match.recipient_id,v_match.conversation_id,'expiry',v_date::text||':'||v_match.id::text,v_due,least(v_due+interval '30 minutes',v_match.expires_at));
 end loop;end if;
 delete from private.notification_view_leases where expires_at<=v_now;
 -- A crashed/in-flight sender is not assumed to have rolled back externally.
 update private.notification_deliveries set state='uncertain' where state='leased' and leased_until<=v_now;
 update private.notification_deliveries d set state='cancelled' from private.notification_events e where e.id=d.event_id and e.expires_at<=v_now and d.state='pending';
 delete from private.notification_events e where e.expires_at<v_now-interval '1 day'
 and not exists(select 1 from private.notification_deliveries d where d.event_id=e.id and d.state in('uncertain','leased'));
end$$;
create function private.push_allowed(v_event private.notification_events,v_subscription private.push_subscriptions) returns boolean language sql volatile security definer set search_path='' as $$
 select v_event.state<>'suppressed' and v_event.expires_at>clock_timestamp() and v_event.user_id=v_subscription.user_id and v_subscription.active
 and v_subscription.created_at<=v_event.occurred_at
 and exists(select 1 from private.notification_config c where c.enabled)
 and exists(select 1 from private.notification_preferences p where p.user_id=v_event.user_id and p.enabled and p.enabled_since<=v_event.occurred_at)
 and private.chat_notification_eligible(v_event.conversation_id,v_event.user_id,v_subscription.session_id)
 and (v_event.kind<>'expiry' or exists(select 1 from private.conversations c where c.id=v_event.conversation_id and c.kind='temporary'))
 and not exists(select 1 from private.notification_view_leases l join auth.sessions s on s.id=l.session_id and s.user_id=l.user_id
 where l.user_id=v_event.user_id and l.conversation_id=v_event.conversation_id and l.expires_at>clock_timestamp() and (s.not_after is null or s.not_after>clock_timestamp()))
$$;
create function private.push_claim() returns jsonb language plpgsql security definer set search_path='' as $$
declare v_event private.notification_events;v_delivery private.notification_deliveries;v_subscription private.push_subscriptions;v_until timestamptz;v_lease uuid:=gen_random_uuid();begin
 perform private.push_backend_guard();
 for v_event in select e.* from private.notification_events e where e.state='pending' order by e.occurred_at,e.id limit 100 for update loop
 if not exists(select 1 from private.push_subscriptions s where s.user_id=v_event.user_id and s.active and private.push_allowed(v_event,s)) then
 update private.notification_events set state='suppressed' where id=v_event.id;continue;end if;
 if v_event.kind='message' then
 select w.until_at into v_until from private.notification_message_windows w where w.user_id=v_event.user_id and w.conversation_id=v_event.conversation_id;
 if v_until>clock_timestamp() then update private.notification_events set state='suppressed' where id=v_event.id;continue;end if;
 insert into private.notification_message_windows(user_id,conversation_id,event_id,until_at) values(v_event.user_id,v_event.conversation_id,v_event.id,clock_timestamp()+interval '5 minutes')
 on conflict(user_id,conversation_id) do update set event_id=excluded.event_id,until_at=excluded.until_at;
 end if;
 insert into private.notification_deliveries(event_id,subscription_id) select v_event.id,s.id from private.push_subscriptions s where s.user_id=v_event.user_id and s.active and private.push_allowed(v_event,s) on conflict do nothing;
 update private.notification_events set state='expanded' where id=v_event.id;
 end loop;
 for v_delivery in select d.* from private.notification_deliveries d where d.state='pending' and d.next_at<=clock_timestamp() and d.attempts<4 order by d.next_at,d.id limit 100 for update loop
 select * into strict v_event from private.notification_events e where e.id=v_delivery.event_id;
 select * into strict v_subscription from private.push_subscriptions s where s.id=v_delivery.subscription_id;
 if not private.push_allowed(v_event,v_subscription) then update private.notification_deliveries set state='cancelled' where id=v_delivery.id;continue;end if;
 update private.notification_deliveries set state='leased',lease=v_lease,leased_until=clock_timestamp()+interval '30 seconds',attempts=attempts+1 where id=v_delivery.id;
 return jsonb_build_object('id',v_delivery.id,'lease',v_lease,'binding',v_subscription.id,'endpoint',v_subscription.endpoint,'p256dh',v_subscription.p256dh,'auth',v_subscription.auth_key,'expires_at',v_event.expires_at,'attempts',v_delivery.attempts+1);
 end loop;return null;
end$$;
create function private.push_authorize(p_delivery uuid,p_lease uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare v_delivery private.notification_deliveries;v_event private.notification_events;v_subscription private.push_subscriptions;begin
 perform private.push_backend_guard();
 select * into v_delivery from private.notification_deliveries d where d.id=p_delivery and d.lease=p_lease and d.state='leased' and d.leased_until>clock_timestamp();
 if v_delivery.id is null then return false;end if;
 select * into strict v_event from private.notification_events e where e.id=v_delivery.event_id;
 select * into strict v_subscription from private.push_subscriptions s where s.id=v_delivery.subscription_id;
 if not private.push_allowed(v_event,v_subscription) then update private.notification_deliveries set state='cancelled' where id=p_delivery;return false;end if;
 return true;
end$$;
create function private.push_result(p_delivery uuid,p_lease uuid,p_result text,p_delay int default 30) returns boolean language plpgsql security definer set search_path='' as $$
declare v_delivery private.notification_deliveries;begin
 perform private.push_backend_guard();
 if p_result not in('accepted','invalid','failed','retry','uncertain') or p_delay not between 1 and 120 then raise exception 'P55_RESULT_INPUT';end if;
 select * into v_delivery from private.notification_deliveries d where d.id=p_delivery and d.lease=p_lease and d.state='leased' and d.leased_until>clock_timestamp();
 if v_delivery.id is null then return false;end if;
 if p_result='invalid' then delete from private.push_subscriptions where id=v_delivery.subscription_id;
 else update private.notification_deliveries set state=case when p_result='retry' and attempts<4 then 'pending' when p_result='retry' then 'failed' else p_result end,
 next_at=clock_timestamp()+make_interval(secs=>p_delay) where id=p_delivery;end if;
 return true;
end$$;
create function public.resolve_my_notification(p_delivery uuid) returns text language plpgsql security definer set search_path='' as $$
declare v_user uuid:=private.push_actor();v_event private.notification_events;begin
 select e.* into v_event from private.notification_deliveries d join private.notification_events e on e.id=d.event_id where d.id=p_delivery and e.user_id=v_user;
 if v_event.id is null then return null;end if;
 if v_event.kind='match' then return '/app/today';end if;
 if not private.chat_notification_eligible(v_event.conversation_id,v_user,(auth.jwt()->>'session_id')::uuid) then return null;end if;
 return '/app/chat/'||v_event.conversation_id::text;
end$$;

-- SQL-owned exact-account cleanup integrates with the existing deletion worker.
-- Its interface/state remains unchanged. No historical function body is replaced.
create function private.push_privacy() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform private.lifecycle_gate();
 if new.state='queued' then
 update private.push_subscriptions set active=false where user_id=new.user_id;
 delete from private.notification_view_leases where user_id=new.user_id;
 update private.notification_events set state='suppressed' where user_id=new.user_id;
 update private.notification_deliveries d set state='cancelled' from private.notification_events e where d.event_id=e.id and e.user_id=new.user_id and d.state in('pending','leased');
 elsif new.state='retention_review' then
 delete from private.notification_events where user_id=new.user_id;
 delete from private.push_subscriptions where user_id=new.user_id;
 delete from private.notification_view_leases where user_id=new.user_id;
 delete from private.notification_message_windows where user_id=new.user_id;
 delete from private.notification_preferences where user_id=new.user_id;
 if exists(select 1 from private.push_subscriptions s where s.user_id=new.user_id) or exists(select 1 from private.notification_events e where e.user_id=new.user_id)
 then raise exception 'P55_ERASURE_UNCONFIRMED';end if;
 end if;return null;
end$$;
create trigger push_privacy after insert or update on private.account_deletions for each row execute function private.push_privacy();
-- Exact Auth session FK cascades revoke devices on native logout/session removal.

-- Extend the existing own-data export without endpoint capability URLs or keys.
create or replace function public.export_my_personal_data() returns jsonb
language plpgsql security definer set search_path='' as $$declare u uuid:=private.matching_verified_user();begin
 perform private.lifecycle_gate();
 if (select count(*)>10000 or coalesce(sum(octet_length(body)),0)>5000000 from private.messages where sender_id=u) then
 raise exception using errcode='54000',message='Assisted access request required for this export size.';end if;
 return jsonb_build_object('format','beyuno-personal-data-v1','generated_at',clock_timestamp(),
 'account',(select jsonb_build_object('id',id,'email',email,'created_at',created_at,'email_confirmed_at',email_confirmed_at) from auth.users where id=u),
 'profile',(select jsonb_build_object('first_name',first_name,'birth_date',birth_date,'gender',gender,'gender_custom',gender_custom,'city',city,'bio',bio,'onboarding_completed_at',onboarding_completed_at,'created_at',created_at,'updated_at',updated_at) from public.profiles where id=u),
 'preferences',(select jsonb_build_object('preferred_genders',preferred_genders,'min_age',min_age,'max_age',max_age,'relationship_intention',relationship_intention,'updated_at',updated_at) from public.dating_preferences where user_id=u),
 'interests',(select jsonb_build_object('selected_ids',selected_ids,'catalog_version',catalog_version,'updated_at',updated_at) from private.profile_interests where user_id=u),
 'participation',(select jsonb_build_object('enabled',enabled,'eligible_from_round_date',eligible_from_round_date,'allow_second_chances',allow_second_chances,'second_chances_disclosure_version',second_chances_disclosure_version,'updated_at',updated_at) from private.matching_participation where user_id=u),
 'legal_acceptances',coalesce((select jsonb_agg(jsonb_build_object('document_id',document_id,'document_type',document_type,'accepted_at',accepted_at)) from public.legal_acceptances where user_id=u),'[]'::jsonb),
 'disclosure',(select jsonb_build_object('accepted_at',accepted_at,'revoked_at',revoked_at,'notice_version',notice_version) from private.profile_disclosure_enrollments where user_id=u),
 'photos',coalesce((select jsonb_agg(jsonb_build_object('slot',g.slot,'position',g.position,'created_at',a.created_at)) from private.photo_gallery_rows(u) g join private.photo_assets a on a.id=g.asset_id),'[]'::jsonb),
 'sent_messages',coalesce((select jsonb_agg(jsonb_build_object('conversation_reference',conversation_id,'body',body,'created_at',created_at) order by created_at,id) from private.messages where sender_id=u),'[]'::jsonb),
 'access_request_required_for',jsonb_build_array('Photo files (available separately through your private gallery)','Received messages and third-party information','Reports, moderation material and security logs require individual rights review','Historical matching snapshots, inferences, recipients and retention information require assisted access'),
 'notifications',jsonb_build_object('enabled',coalesce((select p.enabled from private.notification_preferences p where p.user_id=u),false),
 'dismissed',coalesce((select p.dismissed from private.notification_preferences p where p.user_id=u),false),
 'subscribed_devices',(select count(*) from private.push_subscriptions s where s.user_id=u and s.active)),
 'contact_status','Controller identity and request contact await owner approval; public launch blocked');
end$$;

-- No default EXECUTE privileges, including service_role or inherited browser grants.
do $acl$ declare v_proc record;begin
 for v_proc in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='private' and p.proname in('push_config_guard','push_actor','push_intent','push_message_event','push_match_event','push_backend_guard','push_ready','push_tick','push_allowed','push_claim','push_authorize','push_result','push_privacy'))
 or (n.nspname='public' and p.proname in('get_my_notifications','set_my_notifications','register_my_push','revoke_my_push','touch_my_notification_view','resolve_my_notification')) loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role,push_delivery_backend',v_proc.signature);
 end loop;
end $acl$;
grant execute on function public.get_my_notifications(),public.set_my_notifications(boolean,boolean),public.register_my_push(uuid,text,text,text),public.revoke_my_push(uuid),public.touch_my_notification_view(uuid,uuid,boolean),public.resolve_my_notification(uuid) to authenticated;
grant execute on function private.push_ready(),private.push_tick(),private.push_claim(),private.push_authorize(uuid,uuid),private.push_result(uuid,uuid,text,int) to push_delivery_backend;
do $security$ begin
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 where ((n.nspname='private' and p.proname like 'push_%') or (n.nspname='public' and p.proname in('get_my_notifications','set_my_notifications','register_my_push','revoke_my_push','touch_my_notification_view','resolve_my_notification')))
 and (p.proowner<>'postgres'::regrole or not p.prosecdef or cardinality(p.proconfig) is distinct from 1 or not(p.proconfig && array['search_path=','search_path=""'])
 or (a.grantee<>p.proowner and not(n.nspname='public' and a.grantee='authenticated'::regrole)
 and not(n.nspname='private' and p.proname in('push_ready','push_tick','push_claim','push_authorize','push_result') and a.grantee='push_delivery_backend'::regrole))))
 then raise exception 'P55_FUNCTION_SECURITY';end if;
 if has_table_privilege('authenticated','private.messages','SELECT,INSERT,UPDATE,DELETE') or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 then raise exception 'P55_BOUNDARY';end if;
end $security$;
notify pgrst,'reload schema';
commit;
