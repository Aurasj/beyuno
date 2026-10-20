// This is the entire fresh database inventory. No historical runner is invoked.
// Every fixture and temporary guard belongs to ONE transaction ending ROLLBACK.
export const freshChecks=Object.freeze(['clean-baseline','synthetic-provisioning','authorization-boundaries','sealed-beta-and-publication'])
export function cleanSql(migrations) {
 const ledger=migrations.map(({name})=>`('${name.slice(0,14)}','${name.slice(15,-4)}')`).join(',')
 return `
 do $clean$ declare t record;n bigint;expected bigint;begin
 if exists((select version,name from supabase_migrations.schema_migrations except values ${ledger})
 union all (values ${ledger} except select version,name from supabase_migrations.schema_migrations))
 or (select count(*) from supabase_migrations.schema_migrations)<>51 then raise exception 'unreviewed_migration_ledger';end if;
 if (select count(*) from auth.users)<>0 or (select count(*) from auth.identities)<>0
 or (select count(*) from auth.sessions)<>0 or (select count(*) from auth.refresh_tokens)<>0
 or (select count(*) from auth.audit_log_entries)<>0 or (select count(*) from auth.mfa_factors)<>0
 or (select count(*) from storage.objects)<>0 then raise exception 'zero_initial_accounts_and_objects_required';end if;
 if (select count(*) from storage.buckets)<>1 or not exists(select 1 from storage.buckets
 where id='private-profile-photos' and name=id and not public and file_size_limit=5000000 and allowed_mime_types=array['image/jpeg']) then raise exception 'unexpected_storage_baseline';end if;
 if not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
 or not exists(select 1 from private.beta_environment where singleton and not clean_initialized and initialized_at is null) then raise exception 'sealed_uninitialized_environment_required';end if;
 if (select count(*) from public.legal_documents where document_type in('terms','privacy') and version='dev-0.1' and is_active)<>2 then raise exception 'local_legal_seed_required';end if;
 for t in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname in('public','private') and c.relkind in('r','p') order by 1,2 loop
 expected:=case when t.nspname='public' and t.relname='legal_documents' then 2
 when t.nspname='private' and t.relname in('matching_history_epoch','synthetic_publication_boundary','operational_boundary','beta_environment') then 1 else 0 end;
 execute format('select count(*) from %I.%I',t.nspname,t.relname) into n;
 if n<>expected then raise exception 'nonempty_or_unexpected_application_table';end if;
 end loop;
 end $clean$;`
}
export function fixtureSql(migrations) {
 return `begin;set local lock_timeout='5s';set local statement_timeout='15s';
 select pg_advisory_xact_lock(2101,1);
 lock table auth.users,auth.identities,auth.sessions,auth.refresh_tokens,storage.objects,storage.buckets in share row exclusive mode;
 do $locks$ declare t record;begin
 for t in select n.nspname,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname in('public','private') and c.relkind in('r','p') order by 1,2 loop
 execute format('lock table %I.%I in share row exclusive mode',t.nspname,t.relname);
 end loop;end $locks$;
 ${cleanSql(migrations)}
 create function pg_temp.reject_activation() returns trigger language plpgsql as $$begin raise exception using errcode='42501',message='fresh_synthetic_activation_forbidden';end$$;
 create trigger linux_fresh_beta_guard before insert or update or delete on private.beta_environment for each statement execute function pg_temp.reject_activation();
 create trigger linux_fresh_publication_guard before insert or update or delete on private.operational_boundary for each statement execute function pg_temp.reject_activation();
 do $fixture$ declare u uuid:=gen_random_uuid();begin
 insert into auth.users(id,email,created_at,email_confirmed_at,is_anonymous,raw_user_meta_data)
 values(u,u::text||'@linux-fresh.invalid',clock_timestamp(),clock_timestamp(),false,
 jsonb_build_object('birth_date','1990-01-01','age_confirmed',true,'terms_accepted',true,'terms_version','dev-0.1'));
 if not exists(select 1 from public.profiles where id=u)
 or not exists(select 1 from private.matching_account_state where user_id=u)
 or not exists(select 1 from private.beta_account_origins where user_id=u)
 or exists(select 1 from private.beta_admissions) then raise exception 'synthetic_provisioning_failed';end if;
 if has_table_privilege('anon','auth.users','select')
 or has_table_privilege('authenticated','private.messages','select')
 or has_function_privilege('authenticated','private.beta_initialize_clean()','execute') then raise exception 'authorization_boundary_failed';end if;
 if (select production_enabled from private.operational_boundary where singleton)
 or (select clean_initialized from private.beta_environment where singleton) then raise exception 'activation_forbidden';end if;
 end $fixture$;
 rollback;
 begin read only;${cleanSql(migrations)}commit;
 select 'fresh_synthetic_rollback_passed';`
}
export function recoverySql(migrations,applicationName) {
 if(!/^beyuno_linux_smoke_[a-f0-9]{32}$/.test(applicationName))throw Error('recorded_smoke_application_required')
 return `begin read only;set local lock_timeout='5s';set local statement_timeout='15s';
 do $$begin
 if not pg_try_advisory_xact_lock(2101,1) then raise exception 'active_lifecycle_operation';end if;
 if exists(select 1 from pg_stat_activity where pid<>pg_backend_pid() and backend_type='client backend'
 and (application_name='${applicationName}' or usename='postgres')) then raise exception 'owner_or_fixture_session_still_exists';end if;
 end$$;${cleanSql(migrations)}commit;select 'fresh_read_only_clean_passed';`
}
