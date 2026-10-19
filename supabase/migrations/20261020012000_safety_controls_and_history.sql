-- Forward-only hardening: restrictions must never disable Block or Pause.
select pg_advisory_xact_lock(2101,1);
create or replace function private.safety_participation_guard() returns trigger language plpgsql security definer set search_path='' as $$begin
 if new.enabled and (tg_op='INSERT' or not old.enabled) and private.safety_restricted(new.user_id) then
 raise exception using errcode='42501',message='Matching unavailable.';end if;return new;
end$$;
-- Keep original durable participation receipts before new admission checks.
do $patch$ declare source text;anchor text:=$a$if p_action in ('start','resume') then$a$;begin
 select pg_get_functiondef('private.matching_change(text,bigint,uuid,text,boolean,uuid)'::regprocedure) into source;
 if position(anchor in source)=0 then raise exception using errcode='22023',message='Unexpected participation contract';end if;
 execute replace(source,anchor,anchor||$guard$
    if private.safety_restricted(u) then raise exception using errcode='42501',message='Matching unavailable.';end if;
 $guard$);
end $patch$;
-- Latest notices are bounded. All sanctions remain discoverable for appeals.
alter function public.get_my_safety_center() set schema private;
alter function private.get_my_safety_center() rename to safety_center_legacy;
revoke all on function private.safety_center_legacy() from public,anon,authenticated,service_role;
create function public.get_my_safety_center(p_cursor uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_actor();result jsonb;stamp timestamptz;items jsonb;begin
 result:=private.safety_center_legacy();
 if p_cursor is not null then select started_at into stamp from private.safety_sanctions where id=p_cursor and user_id=u;
 if stamp is null then raise exception using errcode='42501',message='History unavailable.';end if;end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by started_at desc,id desc),'[]') into items from
 (select s.id,s.kind,s.state,s.started_at,s.expires_at,exists(select 1 from private.safety_appeals where sanction_id=s.id) appealed
 from private.safety_sanctions s where user_id=u and (p_cursor is null or (started_at,id)<(stamp,p_cursor)) order by started_at desc,id desc limit 50) x;
 return jsonb_set(result,'{sanctions}',items)||jsonb_build_object('next_cursor',case when jsonb_array_length(items)=50 then items->49->>'id' else null end);
end$$;
create index safety_sanctions_self_history on private.safety_sanctions(user_id,started_at desc,id desc);
revoke all on function public.get_my_safety_center(uuid) from public,anon,service_role;
grant execute on function public.get_my_safety_center(uuid) to authenticated;
