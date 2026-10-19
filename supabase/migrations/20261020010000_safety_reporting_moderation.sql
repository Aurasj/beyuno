-- Phase 5. Forward only; no legacy clearance, moderator, restriction or backfill.
-- Owner-approved temporary holds preserve otherwise-active Connections. Terminal
-- Block/End/legacy safety closures and permanent bans never reopen relationships.
select pg_advisory_xact_lock(2101,1);
create table private.safety_moderators (
 user_id uuid primary key references auth.users on delete restrict,
 active boolean not null default true, can_reconsider boolean not null default false,
 granted_at timestamptz not null default clock_timestamp()
);
create table private.safety_reports (
 id uuid primary key default gen_random_uuid(),
 reporter_id uuid not null references auth.users on delete restrict,
 target_id uuid not null references auth.users on delete restrict,
 conversation_id uuid not null references private.conversations on delete restrict,
 reason text not null check(reason in('harassment','threats','sexual_safety','suspected_minor','fraud','privacy','other')),
 description text not null check(char_length(description)<=2000),
 status text not null default 'new' check(status in('new','review','resolved')),
 assigned_to uuid references private.safety_moderators on delete restrict,
 revision bigint not null default 1 check(revision>0),
 created_at timestamptz not null default clock_timestamp(), resolved_at timestamptz,
 check(reporter_id<>target_id), check((status='resolved')=(resolved_at is not null))
);
-- One pending case per reporter/conversation/reason: repeats cannot flood the
-- queue. A resolved case does not prevent a fresh report of subsequent misconduct.
create unique index safety_pending_report on private.safety_reports(reporter_id,conversation_id,reason) where status<>'resolved';
create index safety_report_queue on private.safety_reports(created_at,id) where status<>'resolved';
create table private.safety_sanctions (
 id uuid primary key default gen_random_uuid(), report_id uuid not null unique references private.safety_reports on delete restrict,
 user_id uuid not null references auth.users on delete restrict,
 moderator_id uuid not null references private.safety_moderators on delete restrict,
 kind text not null check(kind in('24h','7d','30d','ban')),
 started_at timestamptz not null, expires_at timestamptz,
 state text not null check(state in('active','expired','overturned')),
 revision bigint not null default 1 check(revision>0),
 check((kind='ban')=(expires_at is null)), check(expires_at is null or expires_at>started_at)
);
create index safety_sanctions_active on private.safety_sanctions(user_id,expires_at) where state='active';
create table private.safety_appeals (
 id uuid primary key default gen_random_uuid(), sanction_id uuid not null unique references private.safety_sanctions on delete restrict,
 explanation text not null check(char_length(explanation) between 10 and 2000),
 created_at timestamptz not null default clock_timestamp(),
 state text not null default 'pending' check(state in('pending','uphold','reduce','overturn')),
 revision bigint not null default 1 check(revision>0),
 reviewed_at timestamptz, reviewer_id uuid references private.safety_moderators on delete restrict,
 independent_review boolean
);
create index safety_appeal_queue on private.safety_appeals(created_at,id);
create table private.safety_audit (
 id bigint generated always as identity primary key,
 actor_id uuid references auth.users on delete restrict, subject_id uuid references auth.users on delete restrict,
 report_id uuid references private.safety_reports on delete restrict,
 action text not null check(action in('report','claim','context','decision','appeal','appeal_decision','reconsider','expiry','moderator_grant')),
 note text not null default '' check(char_length(note)<=2000),
 decision text check(decision in('no_action','24h','7d','30d','ban','uphold','reduce','overturn')),
 resulting_expires_at timestamptz, independent_review boolean,
 evidence_cursor uuid, evidence_count integer check(evidence_count between 0 and 20),
 occurred_at timestamptz not null default clock_timestamp()
);
create index safety_audit_case on private.safety_audit(report_id,id);
create table private.safety_notices (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete restrict,
 sanction_id uuid not null references private.safety_sanctions on delete restrict,
 event text not null check(event in('sanction','expired','uphold','reduce','overturn')),
 kind text not null check(kind in('24h','7d','30d','ban')), expires_at timestamptz,
 independent_review boolean, created_at timestamptz not null default clock_timestamp()
);
create index safety_notices_self on private.safety_notices(user_id,created_at,id);
create table private.safety_receipts (
 actor_id uuid not null references auth.users on delete restrict, request_id uuid not null,
 action text not null, request_hash text not null, result jsonb not null,
 primary key(actor_id,request_id)
);
create table private.safety_email_outbox (
 id uuid primary key default gen_random_uuid(), notice_id uuid not null unique references private.safety_notices on delete restrict,
 state text not null default 'pending' check(state in('pending','leased','delivered','failed')),
 lease_token uuid, lease_until timestamptz, attempts integer not null default 0 check(attempts between 0 and 5)
);
create index safety_email_due on private.safety_email_outbox(state,lease_until);
create function private.safety_now() returns timestamptz language sql volatile set search_path='' as $$select clock_timestamp()$$;
create function private.safety_restricted(u uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.safety_sanctions where user_id=u and state='active' and (expires_at is null or private.safety_now()<expires_at))
$$;
create function private.safety_actor() returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid;begin
 u:=private.matching_verified_user();perform private.lifecycle_gate();return u;
end$$;
create function private.safety_moderator() returns uuid language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_actor();begin
 if not exists(select 1 from private.safety_moderators where user_id=u and active)
 or private.safety_restricted(u) or not exists(select 1 from private.matching_account_state where user_id=u and suspended_at is null and deleting_at is null and not safety_excluded)
 then raise exception using errcode='42501',message='Review unavailable.';end if;return u;
end$$;
create function private.safety_grant_moderator(u uuid,reconsider boolean default false) returns void language plpgsql security definer set search_path='' as $$begin
 perform private.beta_owner();perform private.lifecycle_gate();
 if not exists(select 1 from auth.users where id=u and email_confirmed_at is not null and deleted_at is null and not is_anonymous)
 or not exists(select 1 from private.matching_account_state where user_id=u and suspended_at is null and deleting_at is null and not safety_excluded)
 or private.safety_restricted(u) then raise exception using errcode='42501';end if;
 insert into private.safety_moderators(user_id,can_reconsider) values(u,reconsider)
 on conflict(user_id) do update set active=true,can_reconsider=excluded.can_reconsider;
 insert into private.safety_audit(subject_id,action,note) values(u,'moderator_grant','Trusted database owner grant');
end$$;
create function private.safety_case(rid uuid,u uuid) returns private.safety_reports language plpgsql security definer set search_path='' as $$
declare r private.safety_reports;begin
 select * into r from private.safety_reports where id=rid for update;
 if r.id is null or u in(r.reporter_id,r.target_id) then raise exception using errcode='42501',message='Review unavailable.';end if;return r;
end$$;
create function private.safety_text(t text,minimum integer) returns text language plpgsql immutable set search_path='' as $$begin
 if t is null or char_length(btrim(t))<minimum or char_length(t)>2000 or t ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]' then raise exception using errcode='22023',message='Check the submitted text.';end if;return btrim(t);
end$$;
create function private.safety_receipt(u uuid,k uuid,a text,args jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.safety_receipts;begin
 if k is null then raise exception using errcode='22023';end if;
 select * into r from private.safety_receipts where actor_id=u and request_id=k;
 if found then
 if r.action<>a or r.request_hash<>private.worker_hash(args) then raise exception using errcode='22023',message='Request conflict.';end if;return r.result;end if;return null;
end$$;
create function private.safety_save_receipt(u uuid,k uuid,a text,args jsonb,result jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin
 insert into private.safety_receipts values(u,k,a,private.worker_hash(args),result);return result;
end$$;
-- A historical released relationship permits reporting AFTER Block/expiry/End,
-- without restoring any access to its content. Prepared/unknown pairs never qualify.
create function private.safety_peer(cid uuid,u uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare m private.daily_matches;begin
 select * into m from private.daily_matches where conversation_id=cid and u in(user_low,user_high);
 if m.id is null or not exists(select 1 from private.published_assignments where match_id=m.id and release_id=m.release_id) then raise exception using errcode='42501',message='Safety action unavailable.';end if;
 if private.operational_origin(m.release_id) then perform private.operational_member(cid);
 elsif not exists(select 1 from private.synthetic_publications where round_id=m.round_id and state='activated') then raise exception using errcode='42501',message='Safety action unavailable.';end if;
 return case when u=m.user_low then m.user_high else m.user_low end;
end$$;
create function public.submit_safety_report(p_conversation uuid,p_reason text,p_description text,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_actor();peer uuid;rid uuid;args jsonb;receipt jsonb;description text;begin
 args:=jsonb_build_array(p_conversation,p_reason,p_description);receipt:=private.safety_receipt(u,p_request_id,'report',args);if receipt is not null then return receipt;end if;
 peer:=private.safety_peer(p_conversation,u);description:=private.safety_text(coalesce(p_description,''),0);
 if p_reason is null or p_reason not in('harassment','threats','sexual_safety','suspected_minor','fraud','privacy','other') then raise exception using errcode='22023',message='Choose a report reason.';end if;
 select id into rid from private.safety_reports where reporter_id=u and conversation_id=p_conversation and reason=p_reason and status<>'resolved';
 if rid is null then
 insert into private.safety_reports(reporter_id,target_id,conversation_id,reason,description) values(u,peer,p_conversation,p_reason,description) returning id into rid;
 insert into private.safety_audit(actor_id,report_id,action) values(u,rid,'report');
 else return jsonb_build_object('received',true);end if;
 return private.safety_save_receipt(u,p_request_id,'report',args,jsonb_build_object('received',true));
end$$;
create function public.block_conversation_person(p_conversation uuid,p_confirm boolean,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_actor();peer uuid;rev bigint;args jsonb;receipt jsonb;begin
 args:=jsonb_build_array(p_conversation,p_confirm);receipt:=private.safety_receipt(u,p_request_id,'block',args);if receipt is not null then return receipt;end if;
 if p_confirm is distinct from true then raise exception using errcode='22023';end if;peer:=private.safety_peer(p_conversation,u);
 select revision into rev from private.matching_participation where user_id=u;
 perform public.block_matching_user(peer,coalesce(rev,0),p_request_id);
 return private.safety_save_receipt(u,p_request_id,'block',args,jsonb_build_object('blocked',true));
end$$;

-- Integrate a separate, auditable moderation restriction into existing authority.
-- Unrelated legacy manual restrictions are NEVER cleared or repurposed.
alter function private.lifecycle_pair_safe(uuid,uuid) rename to safety_legacy_pair_safe;
create function private.lifecycle_pair_safe(a uuid,b uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select private.safety_legacy_pair_safe(a,b) and not private.safety_restricted(a) and not private.safety_restricted(b)
$$;
alter function private.matching_current_facts(uuid) rename to safety_legacy_matching_facts;
create function private.matching_current_facts(u uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare f jsonb;begin
 f:=private.safety_legacy_matching_facts(u);
 -- State remains stable until the gated expiry transaction captures a new version.
 if exists(select 1 from private.safety_sanctions where user_id=u and state='active') then f:=jsonb_set(f,'{restricted}','true');end if;return f;
end$$;
alter function private.disclosure_profile_eligible(uuid) rename to safety_legacy_disclosure_eligible;
create function private.disclosure_profile_eligible(u uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select private.safety_legacy_disclosure_eligible(u) and not private.safety_restricted(u)
$$;
create or replace function private.lifecycle_revoke() returns trigger language plpgsql security definer set search_path='' as $$
declare c private.conversations;u uuid;a uuid;b uuid;t timestamptz;begin
 if tg_table_name='user_blocks' then
 if tg_op='DELETE' or not new.active then return null;end if;a:=least(new.blocker_id,new.blocked_id);b:=greatest(new.blocker_id,new.blocked_id);
 elsif tg_table_name='matching_account_state' then u:=case when tg_op='DELETE' then old.user_id else new.user_id end;
 else u:=new.id;end if;
 for c in select * from private.conversations where state<>'closed' and ((a is not null and user_low=a and user_high=b) or (u is not null and u in(user_low,user_high))) order by id for update loop
 -- Only a MODERATION temporary hold is reversible. Every old restriction,
 -- missing safety row, Block and Auth restriction retains terminal semantics.
 if private.safety_legacy_pair_safe(c.user_low,c.user_high)
 and not exists(select 1 from private.safety_sanctions where state='active' and kind='ban' and user_id in(c.user_low,c.user_high)) then continue;end if;
 perform 1 from private.daily_matches where conversation_id=c.id for update;t:=private.lifecycle_now();
 update private.conversations set state='closed',closed_at=t where id=c.id;
 update private.daily_matches set state='safety_closed',resolved_at=t where conversation_id=c.id and state in('prepared','open');
 update private.connections set state='safety_closed',closed_at=t where conversation_id=c.id and state='active';end loop;return null;
end$$;
create function private.safety_participation_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.enabled and private.safety_restricted(new.user_id) then raise exception using errcode='42501',message='Matching unavailable.';end if;return new;
end$$;
create trigger moderation_participation before insert or update on private.matching_participation for each row execute function private.safety_participation_guard();
create function private.safety_notice(sid uuid,event_name text,independent boolean default null) returns void language plpgsql security definer set search_path='' as $$
declare nid uuid;begin
 insert into private.safety_notices(user_id,sanction_id,event,kind,expires_at,independent_review)
 select user_id,id,event_name,kind,expires_at,independent from private.safety_sanctions where id=sid returning id into nid;
 insert into private.safety_email_outbox(notice_id) values(nid);
end$$;
create function private.safety_refresh(u uuid) returns void language plpgsql security definer set search_path='' as $$
declare s private.safety_sanctions;changed boolean:=false;begin
 perform private.lifecycle_gate();
 for s in select * from private.safety_sanctions where user_id=u and state='active' and expires_at<=private.safety_now() order by id for update loop
 update private.safety_sanctions set state='expired',revision=revision+1 where id=s.id;
 insert into private.safety_audit(report_id,action) values(s.report_id,'expiry');perform private.safety_notice(s.id,'expired');changed:=true;end loop;
 if changed then
 -- Preserve intentional Pause; never turn enabled on or clear another restriction.
 update private.matching_participation set eligible_from_round_date=greatest(eligible_from_round_date,private.matching_next_round(private.safety_now())) where user_id=u and enabled and not private.safety_restricted(u);
 perform private.matching_capture_input(u);end if;
end$$;
create function private.safety_changed(u uuid) returns void language plpgsql security definer set search_path='' as $$
declare c private.conversations;t timestamptz;begin
 perform private.matching_capture_input(u);
 if exists(select 1 from private.safety_sanctions where user_id=u and state='active' and kind='ban') then
 for c in select * from private.conversations where state<>'closed' and u in(user_low,user_high) order by id for update loop
 perform 1 from private.daily_matches where conversation_id=c.id for update;t:=private.lifecycle_now();
 update private.conversations set state='closed',closed_at=t where id=c.id;
 update private.daily_matches set state='safety_closed',resolved_at=t where conversation_id=c.id and state in('prepared','open');
 update private.connections set state='safety_closed',closed_at=t where conversation_id=c.id and state='active';end loop;
 end if;
end$$;
create function public.get_my_safety_center() returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_actor();begin
 perform private.safety_refresh(u);
 return jsonb_build_object('restricted',private.safety_restricted(u),'can_moderate',exists(select 1 from private.safety_moderators where user_id=u and active) and not private.safety_restricted(u),
 'notices',(select coalesce(jsonb_agg(to_jsonb(x) order by created_at desc),'[]') from (select id,event,kind,expires_at,independent_review,created_at from private.safety_notices where user_id=u order by created_at desc,id desc limit 50) x),
 'sanctions',(select coalesce(jsonb_agg(to_jsonb(x) order by started_at desc),'[]') from (select s.id,s.kind,s.state,s.started_at,s.expires_at,exists(select 1 from private.safety_appeals where sanction_id=s.id) appealed from private.safety_sanctions s where user_id=u order by started_at desc,id desc limit 50) x));
end$$;
create function public.submit_safety_appeal(p_sanction uuid,p_explanation text,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_actor();s private.safety_sanctions;args jsonb;receipt jsonb;aid uuid;explanation text;begin
 args:=jsonb_build_array(p_sanction,p_explanation);receipt:=private.safety_receipt(u,p_request_id,'appeal',args);if receipt is not null then return receipt;end if;
 select * into s from private.safety_sanctions where id=p_sanction and user_id=u for update;
 if s.id is null then raise exception using errcode='42501',message='Appeal unavailable.';end if;explanation:=private.safety_text(p_explanation,10);
 if exists(select 1 from private.safety_appeals where sanction_id=s.id) then raise exception using errcode='PT409',message='An appeal already exists.';end if;
 insert into private.safety_appeals(sanction_id,explanation) values(s.id,explanation) returning id into aid;
 insert into private.safety_audit(actor_id,report_id,action) values(u,s.report_id,'appeal');
 return private.safety_save_receipt(u,p_request_id,'appeal',args,jsonb_build_object('received',true));
end$$;
create function public.get_moderation_queue(p_cursor uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_moderator();t timestamptz;begin
 if p_cursor is not null then select created_at into t from private.safety_reports where id=p_cursor and u not in(reporter_id,target_id);if t is null then raise exception using errcode='22023';end if;end if;
 return jsonb_build_object('reports',(select coalesce(jsonb_agg(to_jsonb(x) order by created_at,id),'[]') from
 (select id,reason,description,created_at,status,revision,(assigned_to=u) assigned_to_you from private.safety_reports where status<>'resolved' and u not in(reporter_id,target_id) and (p_cursor is null or (created_at,id)>(t,p_cursor)) order by created_at,id limit 25) x),
 'appeals',(select coalesce(jsonb_agg(to_jsonb(x) order by created_at,id),'[]') from
 (select a.id,a.explanation,a.created_at,a.state,a.revision,s.report_id,s.kind,s.expires_at from private.safety_appeals a join private.safety_sanctions s on s.id=a.sanction_id join private.safety_reports r on r.id=s.report_id where a.state='pending' and u not in(r.reporter_id,r.target_id) order by a.created_at,a.id limit 25) x));
end$$;
create function public.claim_moderation_report(p_report uuid,p_expected_revision bigint,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_moderator();r private.safety_reports;args jsonb;receipt jsonb;begin
 args:=jsonb_build_array(p_report,p_expected_revision);receipt:=private.safety_receipt(u,p_request_id,'claim',args);if receipt is not null then return receipt;end if;r:=private.safety_case(p_report,u);
 if r.revision is distinct from p_expected_revision or r.status='resolved' or r.assigned_to is not null and r.assigned_to<>u then raise exception using errcode='40001',message='Review changed.';end if;
 update private.safety_reports set assigned_to=u,status='review',revision=revision+1 where id=r.id;
 insert into private.safety_audit(actor_id,report_id,action) values(u,r.id,'claim');
 return private.safety_save_receipt(u,p_request_id,'claim',args,jsonb_build_object('claimed',true));
end$$;
create function public.get_moderation_context(p_report uuid,p_justification text,p_cursor uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_moderator();r private.safety_reports;seq bigint;result jsonb;n integer;begin
 r:=private.safety_case(p_report,u);p_justification:=private.safety_text(p_justification,20);
 if r.assigned_to is distinct from u and not exists(select 1 from private.safety_appeals a join private.safety_sanctions s on s.id=a.sanction_id where s.report_id=r.id and a.state='pending') then raise exception using errcode='42501',message='Claim this case first.';end if;
 if p_cursor is not null then select sequence into seq from private.messages where id=p_cursor and conversation_id=r.conversation_id;if seq is null then raise exception using errcode='22023';end if;end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by sequence),'[]'),count(*) into result,n from
 (select id,sequence,body,created_at,case when sender_id=r.reporter_id then 'reporter' else 'reported' end speaker from private.messages where conversation_id=r.conversation_id and (seq is null or sequence>seq) order by sequence limit 20) x;
 insert into private.safety_audit(actor_id,report_id,action,note,evidence_cursor,evidence_count) values(u,r.id,'context',p_justification,p_cursor,n);
 return jsonb_build_object('messages',result);
end$$;
create function public.decide_moderation_report(p_report uuid,p_expected_revision bigint,p_action text,p_note text,p_confirm boolean,p_request_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_moderator();r private.safety_reports;sid uuid;t timestamptz;duration interval;args jsonb;receipt jsonb;begin
 args:=jsonb_build_array(p_report,p_expected_revision,p_action,p_note,p_confirm);receipt:=private.safety_receipt(u,p_request_id,'decision',args);if receipt is not null then return receipt;end if;
 r:=private.safety_case(p_report,u);p_note:=private.safety_text(p_note,20);
 if p_confirm is distinct from true or p_action is null or p_action not in('no_action','24h','7d','30d','ban') then raise exception using errcode='22023';end if;
 if r.revision is distinct from p_expected_revision or r.status<>'review' or r.assigned_to is distinct from u then raise exception using errcode='40001',message='Review changed.';end if;
 t:=private.safety_now();
 if p_action<>'no_action' then
 duration:=case p_action when '24h' then interval '24 hours' when '7d' then interval '168 hours' when '30d' then interval '720 hours' end;
 insert into private.safety_sanctions(report_id,user_id,moderator_id,kind,started_at,expires_at,state) values(r.id,r.target_id,u,p_action,t,((t at time zone 'UTC')+duration) at time zone 'UTC','active') returning id into sid;
 perform private.safety_changed(r.target_id);perform private.safety_notice(sid,'sanction');end if;
 update private.safety_reports set status='resolved',resolved_at=t,revision=revision+1 where id=r.id;
 insert into private.safety_audit(actor_id,report_id,action,note,decision,resulting_expires_at) values(u,r.id,'decision',p_note,p_action,(select expires_at from private.safety_sanctions where id=sid));
 return private.safety_save_receipt(u,p_request_id,'decision',args,jsonb_build_object('recorded',true));
end$$;
create function public.review_safety_appeal(p_appeal uuid,p_expected_revision bigint,p_outcome text,p_reduction text,p_note text,p_confirm boolean,p_request_id uuid,p_exceptional boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_moderator();a private.safety_appeals;s private.safety_sanctions;r private.safety_reports;args jsonb;receipt jsonb;independent boolean;other_available boolean;new_end timestamptz;begin
 args:=jsonb_build_array(p_appeal,p_expected_revision,p_outcome,p_reduction,p_note,p_confirm,p_exceptional);receipt:=private.safety_receipt(u,p_request_id,'appeal_decision',args);if receipt is not null then return receipt;end if;
 select * into a from private.safety_appeals where id=p_appeal for update;select * into s from private.safety_sanctions where id=a.sanction_id for update;r:=private.safety_case(s.report_id,u);
 if a.revision is distinct from p_expected_revision or (a.state<>'pending' and not coalesce(p_exceptional,false)) then raise exception using errcode='40001';end if;
 if p_confirm is distinct from true or p_exceptional is null or p_outcome is null or p_outcome not in('uphold','reduce','overturn') then raise exception using errcode='22023';end if;
 p_note:=private.safety_text(p_note,case when p_exceptional then 50 else 20 end);
 if p_exceptional and not exists(select 1 from private.safety_moderators where user_id=u and can_reconsider and active) then raise exception using errcode='42501';end if;
 independent:=u<>s.moderator_id;
 select exists(select 1 from private.safety_moderators m join auth.users a on a.id=m.user_id join private.matching_account_state z on z.user_id=m.user_id
 where m.active and m.user_id<>s.moderator_id and m.user_id not in(r.reporter_id,r.target_id) and not private.safety_restricted(m.user_id)
 and a.email_confirmed_at is not null and a.deleted_at is null and not a.is_anonymous and (a.banned_until is null or a.banned_until<=clock_timestamp())
 and z.suspended_at is null and z.deleting_at is null and not z.safety_excluded) into other_available;
 if not independent and other_available then raise exception using errcode='42501',message='Independent review is available.';end if;
 if p_outcome='overturn' then update private.safety_sanctions set state='overturned',revision=revision+1 where id=s.id;
 elsif p_outcome='reduce' then
 new_end:=((s.started_at at time zone 'UTC')+case p_reduction when '24h' then interval '24 hours' when '7d' then interval '168 hours' when '30d' then interval '720 hours' end) at time zone 'UTC';
 if new_end is null or s.expires_at is not null and new_end>=s.expires_at then raise exception using errcode='22023',message='Choose a shorter supported duration.';end if;
 update private.safety_sanctions set kind=p_reduction,expires_at=new_end,state=case when s.state='overturned' then 'overturned' when s.state='expired' or private.safety_now()>=new_end then 'expired' else 'active' end,revision=revision+1 where id=s.id;
 end if;
 -- Never reapply an expired/overturned sanction or reopen a terminal relationship.
 perform private.safety_refresh(s.user_id);perform private.safety_changed(s.user_id);
 update private.matching_participation set eligible_from_round_date=greatest(eligible_from_round_date,private.matching_next_round(private.safety_now())) where user_id=s.user_id and enabled and not private.safety_restricted(s.user_id);
 update private.safety_appeals set state=p_outcome,reviewed_at=private.safety_now(),reviewer_id=u,independent_review=independent,revision=revision+1 where id=a.id;
 insert into private.safety_audit(actor_id,report_id,action,note,decision,resulting_expires_at,independent_review) values(u,r.id,case when p_exceptional then 'reconsider' else 'appeal_decision' end,p_note,p_outcome,(select expires_at from private.safety_sanctions where id=s.id),independent);
 perform private.safety_notice(s.id,p_outcome,independent);
 return private.safety_save_receipt(u,p_request_id,'appeal_decision',args,jsonb_build_object('recorded',true));
end$$;

-- Bounded expiry housekeeping, never an activated scheduler or real publication.
alter function private.matching_automation_tick(uuid) rename to safety_legacy_tick;
create function private.matching_automation_tick(root uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'matching_contract_worker' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 if root is not null then perform private.operational_guard(root);end if;
 for u in select distinct s.user_id from private.safety_sanctions s where s.state='active' and s.expires_at<=private.safety_now()
 and (root is null or exists(select 1 from private.matching_shadow_scopes x where x.round_id=root and s.user_id=any(x.fixture_users))) order by s.user_id limit 32 loop perform private.safety_refresh(u);end loop;
 if exists(select 1 from private.safety_sanctions s where s.state='active' and s.expires_at<=private.safety_now()
 and (root is null or exists(select 1 from private.matching_shadow_scopes x where x.round_id=root and s.user_id=any(x.fixture_users)))) then return jsonb_build_object('status','recovery_pending');end if;
 return private.safety_legacy_tick(root);
end$$;

-- Audit/notice/receipt rows are append-only. Exact owner fixture cleanup is the
-- only deletion exception, proven against the still-present synthetic registry.
create function private.safety_immutable() returns trigger language plpgsql security definer set search_path='' as $$
declare root uuid;ids uuid[];o jsonb:=to_jsonb(old);begin
 if tg_op='DELETE' and session_user='postgres' and current_setting('role')='none' then
 root:=nullif(current_setting('safety.fixture_cleanup',true),'')::uuid;
 if root is not null then
 perform private.synthetic_publication_provenance(root);select fixture_users into ids from private.matching_shadow_scopes where round_id=root;
 if (tg_table_name='safety_audit' and ((o->>'actor_id') is null or (o->>'actor_id')::uuid=any(ids)) and ((o->>'subject_id') is null or (o->>'subject_id')::uuid=any(ids)) and ((o->>'report_id') is null or exists(select 1 from private.safety_reports where id=(o->>'report_id')::uuid and reporter_id=any(ids) and target_id=any(ids))))
 or (tg_table_name in('safety_notices','safety_receipts') and coalesce(to_jsonb(old)->>'user_id',to_jsonb(old)->>'actor_id')::uuid=any(ids)) then return old;end if;
 end if;end if;raise exception using errcode='42501',message='Safety evidence is immutable.';
end$$;
create trigger safety_immutable before update or delete on private.safety_audit for each row execute function private.safety_immutable();
create trigger safety_immutable before update or delete on private.safety_notices for each row execute function private.safety_immutable();
create trigger safety_immutable before update or delete on private.safety_receipts for each row execute function private.safety_immutable();
create function private.safety_cleanup_fixture(root uuid) returns void language plpgsql security definer set search_path='' as $$
declare ids uuid[];begin
 perform private.beta_owner();perform private.lifecycle_gate();perform private.synthetic_publication_provenance(root);select fixture_users into ids from private.matching_shadow_scopes where round_id=root;
 if exists(select 1 from private.safety_reports where (reporter_id=any(ids) or target_id=any(ids) or assigned_to=any(ids)) and not(reporter_id=any(ids) and target_id=any(ids) and (assigned_to is null or assigned_to=any(ids))))
 or exists(select 1 from private.safety_sanctions where (user_id=any(ids) or moderator_id=any(ids)) and not(user_id=any(ids) and moderator_id=any(ids)))
 or exists(select 1 from private.safety_appeals a join private.safety_sanctions s on s.id=a.sanction_id where a.reviewer_id=any(ids) and not(s.user_id=any(ids))) then raise exception using errcode='42501',message='Mixed moderation scope.';end if;
 perform set_config('safety.fixture_cleanup',root::text,true);
 delete from private.safety_email_outbox where notice_id in(select id from private.safety_notices where user_id=any(ids));
 delete from private.safety_receipts where actor_id=any(ids);
 delete from private.safety_notices where user_id=any(ids);
 delete from private.safety_audit where actor_id=any(ids) or subject_id=any(ids) or report_id in(select id from private.safety_reports where reporter_id=any(ids) and target_id=any(ids));
 delete from private.safety_appeals where sanction_id in(select id from private.safety_sanctions where user_id=any(ids));
 delete from private.safety_sanctions where user_id=any(ids);
 delete from private.safety_reports where reporter_id=any(ids) and target_id=any(ids);
 delete from private.safety_moderators where user_id=any(ids);
 perform set_config('safety.fixture_cleanup','',true);
end$$;
-- Delivery authority is a distinct backend-only NOLOGIN role. No provider is
-- configured; callers must supply a provider supporting job-ID idempotency.
create role safety_email_backend nologin noinherit;
grant safety_email_backend to postgres;
grant usage on schema private to safety_email_backend;
create function private.safety_email_claim() returns jsonb language plpgsql security definer set search_path='' as $$
declare j record;result jsonb:='[]';token uuid;begin
 perform private.lifecycle_gate();
 if current_setting('role')<>'safety_email_backend' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 update private.safety_email_outbox set state='failed' where state='leased' and attempts>=5 and lease_until<=private.safety_now();
 for j in select o.id,a.email from private.safety_email_outbox o join private.safety_notices n on n.id=o.notice_id join auth.users a on a.id=n.user_id
 where o.attempts<5 and (o.state='pending' or o.state='leased' and o.lease_until<=private.safety_now()) and a.deleted_at is null and a.email_confirmed_at is not null
 order by o.id limit 10 for update of o loop
 token:=gen_random_uuid();update private.safety_email_outbox set state='leased',lease_token=token,lease_until=private.safety_now()+interval '2 minutes',attempts=attempts+1 where id=j.id;
 result:=result||jsonb_build_array(jsonb_build_object('id',j.id,'token',token,'to',j.email,'template','account_update','path','/app/safety'));end loop;return result;
end$$;
create function private.safety_email_finish(p_job uuid,p_token uuid,p_delivered boolean) returns void language plpgsql security definer set search_path='' as $$
declare j private.safety_email_outbox;begin
 perform private.lifecycle_gate();if current_setting('role')<>'safety_email_backend' and not(session_user='postgres' and current_setting('role')='none') then raise exception using errcode='42501';end if;
 select * into j from private.safety_email_outbox where id=p_job for update;
 if j.lease_token is distinct from p_token or p_token is null then raise exception using errcode='40001';end if;
 if j.state='delivered' and p_delivered then return;end if;
 if j.state<>'leased' or j.lease_until<=private.safety_now() or p_delivered is null then raise exception using errcode='40001';end if;
 update private.safety_email_outbox set state=case when p_delivered then 'delivered' when attempts>=5 then 'failed' else 'pending' end where id=p_job;
end$$;
-- Tables and all new helpers fail closed. No public table/view/Realtime exposure.
do $$declare t text;f record;begin
 foreach t in array array['safety_moderators','safety_reports','safety_sanctions','safety_appeals','safety_audit','safety_notices','safety_receipts','safety_email_outbox'] loop
 execute format('alter table private.%I enable row level security',t);
 execute format('revoke all on private.%I from public,anon,authenticated,service_role,matching_shadow_worker,matching_contract_worker,photo_storage_backend',t);
 execute format('create trigger safety_gate before insert or update or delete on private.%I for each statement execute function private.matching_write_gate()',t);
 end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and (p.proname like 'safety_%' or p.proname in('lifecycle_pair_safe','matching_current_facts','disclosure_profile_eligible','matching_automation_tick')) loop
 execute format('revoke all on function %s from public,anon,authenticated,service_role,matching_shadow_worker,matching_contract_worker,photo_storage_backend',f.signature);end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in('submit_safety_report','block_conversation_person','get_my_safety_center','submit_safety_appeal','get_moderation_queue','claim_moderation_report','get_moderation_context','decide_moderation_report','review_safety_appeal') loop
 execute format('revoke all on function %s from public,anon,service_role',f.signature);execute format('grant execute on function %s to authenticated',f.signature);end loop;
end$$;
grant execute on function private.matching_automation_tick(uuid) to matching_contract_worker;

revoke all on function private.safety_email_claim(),private.safety_email_finish(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function private.safety_email_claim(),private.safety_email_finish(uuid,uuid,boolean) to safety_email_backend;
