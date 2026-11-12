-- New independent read-only verifier; use only on the API-verified project ref.
begin isolation level repeatable read read only;
set local statement_timeout='5s';set local lock_timeout='2s';set local transaction_timeout='10s';
do $verify$ declare x record;r oid;begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
 or current_setting('server_version_num')::int not between 170000 and 179999 then raise exception 'BCRED_IDENTITY';end if;
 if (select count(*) from supabase_migrations.schema_migrations)<>56 or
 (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m)
 is distinct from '8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da' then raise exception 'BCRED_LEDGER';end if;
 if (select count(*) from auth.users)<>0 or (select count(*) from auth.identities)<>0 or (select count(*) from auth.sessions)<>0
 or (select count(*) from public.profiles)<>0 or (select count(*) from storage.objects)<>0 or (select count(*) from storage.buckets)<>2
 or exists(select 1 from storage.buckets where public) then raise exception 'BCRED_PRESERVATION';end if;
 if not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized)
 or not exists(select 1 from private.notification_config where singleton and not enabled) then raise exception 'BCRED_SEALS';end if;

 if (SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(r.rolname,r.rolcanlogin,r.rolinherit,r.rolsuper,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolbypassrls,(SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,p.prosecdef,pg_get_userbyid(p.proowner),p.proconfig,p.proacl,p.prosrc) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='private' AND has_function_privilege(r.oid,p.oid,'EXECUTE'))) ORDER BY r.rolname)::text,'UTF8')),'hex') AS fingerprint FROM pg_roles r WHERE r.rolname IN ('matching_contract_worker','photo_storage_backend','photo_ingress_backend','photo_ingress_cleanup')) is distinct from '2e8e464218ed5653269159e912fd4d0ff63e4dc50cedc83d9f29774f8319098b' then raise exception 'BCRED_CAPABILITY_FINGERPRINT';end if;
 if (select count(*) from pg_roles where rolname ~ '^beyuno_.*_login$')<>4 then raise exception 'BCRED_LOGIN_INVENTORY';end if;
 for x in select * from (values('beyuno_matching_login','matching_contract_worker'),('beyuno_photo_login','photo_storage_backend'),('beyuno_ingress_login','photo_ingress_backend'),('beyuno_ingress_cleanup_login','photo_ingress_cleanup')) v(login,cap) loop
  select oid into r from pg_roles where rolname=x.login and rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls and rolconnlimit=4;
  if r is null or not(select count(*)=1 and bool_and(c.rolname=x.cap and not m.admin_option and not m.inherit_option and m.set_option) from pg_auth_members m join pg_roles c on c.oid=m.roleid where m.member=r)
  or pg_has_role(x.login,x.cap,'USAGE') then raise exception 'BCRED_LOGIN_OR_MEMBERSHIP';end if;
  if not exists(select 1 from pg_roles where rolname=x.cap and not rolcanlogin and not rolinherit and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
  or exists(select 1 from pg_auth_members where member=(select oid from pg_roles where rolname=x.cap)) then raise exception 'BCRED_CAPABILITY';end if;
  if not has_database_privilege(x.login,'postgres','CONNECT') or not has_schema_privilege(x.login,'supabase_migrations','USAGE') or not has_table_privilege(x.login,'supabase_migrations.schema_migrations','SELECT')
  or has_table_privilege(x.login,'supabase_migrations.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_schema_privilege(x.login,'supabase_migrations','CREATE') then raise exception 'BCRED_METADATA';end if;
  if exists(select 1 from pg_namespace n where n.nspname in('public','private','auth','storage') and (has_schema_privilege(x.login,n.oid,'CREATE') or has_schema_privilege(x.cap,n.oid,'CREATE')))
  or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','private','auth','storage') and c.relkind in('r','p','v','m','f') and (has_table_privilege(x.login,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_table_privilege(x.cap,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
  or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and has_function_privilege(x.login,p.oid,'EXECUTE')) then raise exception 'BCRED_EXCESS_PRIVILEGE';end if;
 end loop;
 if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend' and (state='active' or state like 'idle in transaction%'))
 or exists(select 1 from pg_locks where pid<>pg_backend_pid() and (not granted or (relation in('supabase_migrations.schema_migrations'::regclass,'auth.users'::regclass,'storage.objects'::regclass,'storage.buckets'::regclass) and mode in('RowExclusiveLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock')))) then raise exception 'BCRED_ACTIVITY_OR_LOCK';end if;
end $verify$;
select 'BCRED_READONLY_VERIFIED' as marker,56 as ledger;
rollback;
