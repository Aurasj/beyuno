-- Candidate only: no LOGIN creation, grants, activation or application data writes.
begin;
set local statement_timeout='5s';set local lock_timeout='2s';
select pg_advisory_xact_lock(2101,1);
do $pre$ begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
 then raise exception 'RPUSH_EXECUTION_IDENTITY';end if;
 if (select count(*) from supabase_migrations.schema_migrations)<>56
 or (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by m.version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m)
 is distinct from '8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'
 then raise exception 'RPUSH_LEDGER';end if;
 if not exists(select 1 from private.notification_config where singleton and not enabled)
 or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 then raise exception 'RPUSH_DISABLED_REQUIRED';end if;
 if not exists(select 1 from pg_proc where oid='private.push_backend_guard()'::regprocedure
 and prosecdef and pg_get_userbyid(proowner)='postgres' and cardinality(proconfig)=1
 and proconfig && array['search_path=','search_path=""'] and encode(sha256(convert_to(prosrc,'UTF8')),'hex')='5cf148cda44f6c126afdb27ce1546bee6740c0ad60b086bd3b512e0e869fee26')
 then raise exception 'RPUSH_SOURCE_OR_SECURITY';end if;
end $pre$;
-- Snapshot existing owner, ACL and security settings for post-replacement checks.
create temporary table rpush_before on commit drop as select proowner,proacl,prosecdef,proconfig from pg_proc where oid='private.push_backend_guard()'::regprocedure;
create or replace function private.push_backend_guard() returns void language plpgsql security definer set search_path='' as $body$
begin
 if current_setting('role')<>'push_delivery_backend' or auth.uid() is not null
 then raise exception using errcode='42501',message='Notification worker required.';end if;
 if session_user<>'postgres' then
  if session_user<>'beyuno_push_login' or not exists(select 1 from pg_roles r where r.rolname=session_user
    and r.rolcanlogin and not r.rolinherit and not r.rolsuper and not r.rolcreatedb and not r.rolcreaterole and not r.rolreplication and not r.rolbypassrls)
   or not (select count(*)=1 and bool_and(cap.rolname='push_delivery_backend' and not m.admin_option and not m.inherit_option and m.set_option)
      from pg_auth_members m join pg_roles cap on cap.oid=m.roleid where m.member=(select oid from pg_roles where rolname=session_user))
   or pg_has_role(session_user,'push_delivery_backend','USAGE')
   or exists(select 1 from pg_auth_members where member=(select oid from pg_roles where rolname='push_delivery_backend'))
   or not exists(select 1 from pg_roles where rolname='push_delivery_backend' and not rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
  then raise exception using errcode='42501',message='Notification worker required.';end if;
 end if;
 perform private.lifecycle_gate();
end $body$;
do $post$ begin
 if not exists(select 1 from pg_proc p cross join rpush_before b where p.oid='private.push_backend_guard()'::regprocedure
 and p.proowner=b.proowner and p.proacl is not distinct from b.proacl and p.prosecdef=b.prosecdef and p.proconfig=b.proconfig)
 then raise exception 'RPUSH_SECURITY_DRIFT';end if;
end $post$;
commit;
