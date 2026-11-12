-- Candidate62. Separately approved payload minimisation, not full physical erasure.
begin;
set local statement_timeout='5s';set local lock_timeout='2s';
select pg_advisory_xact_lock(2101,1);
do $pre$ begin
 if current_database()<>'postgres' or session_user<>'postgres' or current_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null
 or current_setting('server_version_num')::int/10000<>17
 or (select count(*) from supabase_migrations.schema_migrations)<>61
 or not exists(select 1 from supabase_migrations.schema_migrations where version='20261111160404' and name='bounded_privacy_retention' and cardinality(statements)=1 and encode(sha256(convert_to(statements[1],'UTF8')),'hex')='5cd321edbe0a938216972a8fb6e042d0c41c00da728c629a8d8d8f5a464f4973')
 or exists(select 1 from auth.users) or exists(select 1 from storage.objects)
 or exists(select 1 from private.production_round_permits)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 or not exists(select 1 from private.notification_config where singleton and not enabled)
 then raise exception 'HISTORY62_BASELINE';end if;
end $pre$;
create table private.history_erasure_policy(
 singleton boolean primary key default true check(singleton),policy jsonb not null,
 approved_at timestamptz,approval_id uuid,evidence_digest text,
 check((approved_at is null)=(approval_id is null)),check((approved_at is null)=(evidence_digest is null))
);
insert into private.history_erasure_policy(policy) values('{"version":"closed-history-v1","days":30,"scope":"closed_nonfixture_payload_only","evidence":"retain_minimal_digests_and_fairness","photo_erasure":"unchanged","physical_erasure_proven":false}');
create table private.history_erasure_receipts(
 table_name text not null,object_key text not null,transaction_id text not null,
 before_digest text not null check(before_digest~'^[a-f0-9]{64}$'),after_digest text not null check(after_digest~'^[a-f0-9]{64}$'),
 approval_id uuid not null,recorded_at timestamptz not null default clock_timestamp(),
 primary key(table_name,object_key)
);
alter table private.history_erasure_policy enable row level security;
alter table private.history_erasure_receipts enable row level security;
revoke all on private.history_erasure_policy,private.history_erasure_receipts from public,anon,authenticated,service_role,privacy_retention_backend;
create trigger immutable_history_erasure_receipt before update or delete on private.history_erasure_receipts
 for each row execute function private.retention_receipt_immutable();
create function private.history_erasure_policy_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform private.retention_owner();
 if tg_op<>'UPDATE' or old.approved_at is not null or new.approved_at is null or new.approval_id is null
 or new.evidence_digest!~'^[a-f0-9]{64}$' or new.policy is distinct from old.policy or new.singleton is distinct from old.singleton
 then raise exception using errcode='42501';end if;return new;
end$$;
create trigger history_policy_guard before update or delete on private.history_erasure_policy for each row execute function private.history_erasure_policy_guard();
create function private.approve_history_erasure(p_digest text,p_approval uuid,p_evidence text,p_confirmation text) returns void
language plpgsql security definer set search_path='' as $$begin
 perform private.retention_owner();
 if p_confirmation is distinct from 'owner-approved-closed-history-payload-minimisation-v1' or p_approval is null
 or p_evidence is null or p_evidence!~'^[a-f0-9]{64}$'
 or p_digest is distinct from(select private.worker_hash(policy) from private.history_erasure_policy where singleton)
 then raise exception using errcode='22023';end if;
 update private.history_erasure_policy set approved_at=clock_timestamp(),approval_id=p_approval,evidence_digest=p_evidence where singleton;
end$$;
-- This helper is never callable by browser/worker roles. A durable receipt must
-- match THIS transaction and the exact before/after rows; GUCs are not authority.
create function private.history_erasure_permitted(t text,a jsonb,b jsonb) returns boolean
language plpgsql security definer set search_path='' as $$declare k text;begin
 if not exists(select 1 from private.history_erasure_policy where singleton and approved_at is not null) then return false;end if;
 if t='messages' then
 k:=a->>'id';if b is distinct from (a||jsonb_build_object('body','[Message removed under retention policy]')) then return false;end if;
 elsif t='matching_input_versions' then
 k:=(a->>'user_id')||':'||(a->>'version');if b is distinct from(a||jsonb_build_object('facts','{}'::jsonb)) then return false;end if;
 elsif t='operational_inputs' then
 k:=(a->>'round_id')||':'||(a->>'user_id');if b is distinct from(a||jsonb_build_object('candidate','{}'::jsonb)) then return false;end if;
 elsif t='matching_round_consents' then
 k:=(a->>'round_id')||':'||(a->>'user_id')||':'||(a->>'revision');
 if b is distinct from(a||jsonb_build_object('min_age',null,'max_age',null,'intent_flexibility',false)) then return false;end if;
 else return false;end if;
 return exists(select 1 from private.history_erasure_receipts e where e.table_name=t and e.object_key=k
 and e.transaction_id=pg_current_xact_id()::text and e.before_digest=private.worker_hash(a) and e.after_digest=private.worker_hash(b));
end$$;
-- Source-pinned patches preserve all ordinary immutability rules and ACLs.
do $patch$ declare x record;b text;d text;a aclitem[];begin
for x in select * from(values ('private.messaging_record_guard()','973eb6da3ad36348e22f126557cc9bd7802a372b12ba4728e63a36bb09df3ebd'),('private.matching_history_immutable()','ec3575e36733869d2fcdc65e8549eed5ae6fea6cb2ee202adbdce12e3ae69c11'),('private.operational_immutable()','d219a4e482ac359feec960ffacd5418c072e39f848d51309604ca5dae5712ebb')) t(sig,digest) loop
select prosrc,proacl into b,a from pg_proc where oid=to_regprocedure(x.sig) and pg_get_userbyid(proowner)='postgres';
if exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=to_regprocedure(x.sig) and a.grantee<>p.proowner) then raise exception 'HISTORY62_GUARD_ACL';end if;
if b is null or encode(sha256(convert_to(b,'UTF8')),'hex')<>x.digest then raise exception 'HISTORY62_GUARD_SOURCE';end if;
d:=replace(b,'begin','begin if tg_op=''UPDATE'' and private.history_erasure_permitted(tg_table_name,to_jsonb(old),to_jsonb(new)) then return new;end if;');
if d=b then raise exception 'HISTORY62_EMPTY_PATCH';end if;execute replace(pg_get_functiondef(to_regprocedure(x.sig)),b,d);
if (select proacl is distinct from a from pg_proc where oid=to_regprocedure(x.sig)) then raise exception 'HISTORY62_ACL';end if;end loop;end $patch$;
create function private.history_erasure_held(u uuid,v uuid,c uuid,r uuid) returns boolean
language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.retention_holds h where h.cleared_at is null and
 ((h.category='closed_conversation' and h.object_id=c) or(h.category='matching_snapshot' and h.object_id=r)))
 or exists(select 1 from private.safety_reports q where (q.conversation_id=c or q.target_id in(u,v) or q.reporter_id in(u,v)) and
 (q.status<>'resolved' or q.resolved_at is null
 or q.resolved_at+case when exists(select 1 from private.safety_sanctions s where s.report_id=q.id) then interval '180 days' else interval '90 days' end>clock_timestamp()
 or exists(select 1 from private.retention_holds h where h.category='resolved_report' and h.object_id=q.id and h.cleared_at is null)
 or exists(select 1 from private.safety_sanctions s where s.report_id=q.id and
 (s.state='active' or s.expires_at is null or greatest(s.expires_at,(select max(a.reviewed_at) from private.safety_appeals a where a.sanction_id=s.id))+interval '180 days'>clock_timestamp()
 or exists(select 1 from private.safety_appeals a where a.sanction_id=s.id and a.state='pending')
 or exists(select 1 from private.retention_holds h where h.category='completed_sanction' and h.object_id=s.id and h.cleared_at is null)))))
$$;
create function private.history_round_due(rid uuid) returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.matching_rounds r join private.operational_rounds o on o.round_id=r.id
 where r.id=rid and r.state in('completed','failed','cancelled') and o.mode='production' and o.scope_id is null
 and o.state in('completed','failed','cancelled') and o.lease_until is null
 and coalesce(r.completed_at,r.stale_at)+interval '30 days'<=clock_timestamp()
 and not exists(select 1 from private.matching_shadow_scopes s where s.round_id=r.id)
 and not exists(select 1 from private.daily_matches m where m.round_id=r.id and (m.state in('prepared','open') or m.resolved_at is null)))
$$;
create function private.run_history_erasure(p_limit integer default 25) returns jsonb language plpgsql security definer set search_path='' as $$
declare j record;before_value jsonb;after_value jsonb;key_value text;approval uuid;n integer:=0;begin
 perform private.retention_backend_guard();
 if p_limit is null or p_limit not between 1 and 50 then raise exception using errcode='22023';end if;
 select approval_id into approval from private.history_erasure_policy where singleton and approved_at is not null;
 if approval is null or not exists(select 1 from private.retention_policy where singleton and approved_at is not null and review_due_at>clock_timestamp()) then raise exception using errcode='42501',message='Separate history and retention approval required';end if;
 for j in select * from(
 select 'messages'::text as t,m.id as id,m.sender_id as u,0::bigint as ver,m.conversation_id as r from private.messages m
 join private.conversations c on c.id=m.conversation_id where c.state='closed' and c.closed_at+interval '30 days'<=clock_timestamp()
 and m.body<>'[Message removed under retention policy]'
 and not exists(select 1 from private.matching_shadow_scopes s where c.user_low=any(s.fixture_users) or c.user_high=any(s.fixture_users))
 and not exists(select 1 from private.operational_baselines b where b.user_id in(c.user_low,c.user_high) and b.scope_id is not null)
 and not private.history_erasure_held(c.user_low,c.user_high,c.id,(select round_id from private.daily_matches where conversation_id=c.id limit 1))
 union all select 'matching_input_versions',null::uuid,a.user_id,a.version,null::uuid from private.matching_input_versions a
 where a.facts<>'{}'::jsonb and a.version<(select version from private.matching_input_heads h where h.user_id=a.user_id)
 and (select min(b.admitted_at) from private.matching_input_versions b where b.user_id=a.user_id and b.version>a.version)+interval '30 days'<=clock_timestamp()
 and not exists(select 1 from private.matching_shadow_scopes s where a.user_id=any(s.fixture_users))
 and not exists(select 1 from private.operational_baselines b where b.user_id=a.user_id and b.scope_id is not null)
 and not private.history_erasure_held(a.user_id,a.user_id,null,null)
 and not exists(select 1 from private.matching_round_participants p where p.user_id=a.user_id and p.input_version=a.version and (not private.history_round_due(p.round_id) or private.history_erasure_held(a.user_id,a.user_id,null,p.round_id)))
 and not exists(select 1 from private.operational_inputs p where p.user_id=a.user_id and p.input_version=a.version and (not private.history_round_due(p.round_id) or private.history_erasure_held(a.user_id,a.user_id,null,p.round_id)))
 union all select 'operational_inputs',null::uuid,p.user_id,0,p.round_id from private.operational_inputs p
 where p.candidate<>'{}'::jsonb and private.history_round_due(p.round_id) and not private.history_erasure_held(p.user_id,p.user_id,null,p.round_id)
 union all select 'matching_round_participants',null::uuid,p.user_id,0,p.round_id from private.matching_round_participants p
 where (p.age is not null or p.gender is not null or p.preferred_genders is not null or p.min_age is not null or p.max_age is not null or p.relationship_intention is not null or p.intent_flexibility or cardinality(p.blocked_ids)>0)
 and private.history_round_due(p.round_id) and not private.history_erasure_held(p.user_id,p.user_id,null,p.round_id)
 union all select 'matching_round_consents',null::uuid,p.user_id,p.revision,p.round_id from private.matching_round_consents p
 where(p.min_age is not null or p.max_age is not null or p.intent_flexibility) and private.history_round_due(p.round_id) and not private.history_erasure_held(p.user_id,p.user_id,null,p.round_id)
 union all select 'operational_rounds',null::uuid,null::uuid,0,o.round_id from private.operational_rounds o where o.payload is not null and private.history_round_due(o.round_id)
 and not exists(select 1 from private.operational_inputs p where p.round_id=o.round_id and private.history_erasure_held(p.user_id,p.user_id,null,o.round_id))
 ) x where not exists(select 1 from private.history_erasure_receipts e where e.table_name=x.t and e.object_key=case when x.t='messages' then x.id::text when x.t='matching_input_versions' then x.u::text||':'||x.ver::text when x.t='operational_rounds' then x.r::text else x.r::text||':'||x.u::text||case when x.t='matching_round_consents' then ':'||x.ver::text else '' end end)
 order by t,r,u,ver,id limit p_limit loop
 if j.t='messages' then select to_jsonb(m) into strict before_value from private.messages m where id=j.id for update;after_value:=before_value||jsonb_build_object('body','[Message removed under retention policy]');key_value:=j.id::text;
 elsif j.t='matching_input_versions' then select to_jsonb(m) into strict before_value from private.matching_input_versions m where user_id=j.u and version=j.ver for update;after_value:=before_value||jsonb_build_object('facts','{}'::jsonb);key_value:=j.u::text||':'||j.ver::text;
 elsif j.t='operational_inputs' then select to_jsonb(m) into strict before_value from private.operational_inputs m where round_id=j.r and user_id=j.u for update;after_value:=before_value||jsonb_build_object('candidate','{}'::jsonb);key_value:=j.r::text||':'||j.u::text;
 elsif j.t='matching_round_consents' then select to_jsonb(m) into strict before_value from private.matching_round_consents m where round_id=j.r and user_id=j.u and revision=j.ver for update;after_value:=before_value||jsonb_build_object('min_age',null,'max_age',null,'intent_flexibility',false);key_value:=j.r::text||':'||j.u::text||':'||j.ver::text;
 elsif j.t='matching_round_participants' then select to_jsonb(m) into strict before_value from private.matching_round_participants m where round_id=j.r and user_id=j.u for update;after_value:=before_value||jsonb_build_object('age',null,'gender',null,'preferred_genders',null,'min_age',null,'max_age',null,'relationship_intention',null,'intent_flexibility',false,'blocked_ids','{}'::uuid[]);key_value:=j.r::text||':'||j.u::text;
 elsif j.t='operational_rounds' then select to_jsonb(m) into strict before_value from private.operational_rounds m where round_id=j.r for update;after_value:=before_value||jsonb_build_object('payload',null);key_value:=j.r::text;
 else raise exception 'HISTORY62_SCOPE';end if;
 insert into private.history_erasure_receipts(table_name,object_key,transaction_id,before_digest,after_digest,approval_id)
 values(j.t,key_value,pg_current_xact_id()::text,private.worker_hash(before_value),private.worker_hash(after_value),approval);
 if j.t='messages' then update private.messages set body=after_value->>'body' where id=j.id;
 elsif j.t='matching_input_versions' then update private.matching_input_versions set facts='{}' where user_id=j.u and version=j.ver;
 elsif j.t='operational_inputs' then update private.operational_inputs set candidate='{}' where round_id=j.r and user_id=j.u;
 elsif j.t='matching_round_consents' then update private.matching_round_consents set min_age=null,max_age=null,intent_flexibility=false where round_id=j.r and user_id=j.u and revision=j.ver;
 elsif j.t='matching_round_participants' then update private.matching_round_participants set age=null,gender=null,preferred_genders=null,min_age=null,max_age=null,relationship_intention=null,intent_flexibility=false,blocked_ids='{}' where round_id=j.r and user_id=j.u;
 else update private.operational_rounds set payload=null where round_id=j.r;end if;
 n:=n+1;
 end loop;
 return jsonb_build_object('payloads_redacted',n,'physical_erasure_proven',false,'account_erasure_complete',false);
end$$;
revoke all on function private.history_erasure_policy_guard(),private.approve_history_erasure(text,uuid,text,text),private.history_erasure_permitted(text,jsonb,jsonb),private.history_erasure_held(uuid,uuid,uuid,uuid),private.history_round_due(uuid),private.run_history_erasure(integer) from public,anon,authenticated,service_role,privacy_retention_backend;
grant execute on function private.run_history_erasure(integer) to privacy_retention_backend;
commit;
