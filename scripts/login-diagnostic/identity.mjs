// All fifteen original acceptance conditions, now attributed independently.
export const predicates={
 database_identity:"current_database()='postgres'",
 current_identity:'current_user=$1',session_identity:'session_user=$1',
 role_unset:"current_setting('role')='none'",
 server_version:"current_setting('server_version_num')::int BETWEEN 170000 AND 179999",
 database_hop_tls:'EXISTS(SELECT 1 FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)',
 restricted_login:'EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$1 AND rolcanlogin AND NOT rolinherit AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls)',
 sole_capability_membership:'(SELECT count(*)=1 AND bool_and(cap.rolname=$2 AND NOT m.admin_option AND NOT m.inherit_option AND m.set_option) FROM pg_auth_members m JOIN pg_roles cap ON cap.oid=m.roleid WHERE m.member=(SELECT oid FROM pg_roles WHERE rolname=$1))',
 no_inherited_capability:"NOT pg_has_role($1,$2,'USAGE')",
 no_application_table_access:"NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','private','auth','storage') AND c.relkind IN ('r','p','v','m','f') AND has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))",
 ledger_schema_usage:"has_schema_privilege($1,'supabase_migrations','USAGE')",
 ledger_select:"has_table_privilege($1,'supabase_migrations.schema_migrations','SELECT')",
 no_ledger_write:"NOT has_table_privilege($1,'supabase_migrations.schema_migrations','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')",
 no_ledger_schema_create:"NOT has_schema_privilege($1,'supabase_migrations','CREATE')",
 no_direct_private_execute:"NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='private' AND has_function_privilege($1,p.oid,'EXECUTE'))",
}
export const identitySql='SELECT '+Object.entries(predicates).map(([key,sql])=>`(${sql}) AS ${key}`).join(', ')
export function failedAssertions(rows){
 const keys=Object.keys(predicates)
 if(!Array.isArray(rows)||rows.length!==1||!rows[0]||Object.keys(rows[0]).length!==keys.length||keys.some(k=>!Object.hasOwn(rows[0],k)))return ['BCRED_ASSERT_RESULT_SHAPE']
 return keys.filter(k=>rows[0][k]!==true).map(k=>'BCRED_ASSERT_'+k.toUpperCase())
}
export const pairs={beyuno_matching_login:'matching_contract_worker',beyuno_photo_login:'photo_storage_backend',beyuno_ingress_login:'photo_ingress_backend',beyuno_ingress_cleanup_login:'photo_ingress_cleanup'}
export const ledgerSql="SELECT count(*)::int AS count,encode(sha256(convert_to(jsonb_agg(to_jsonb(m) ORDER BY m.version)::text,'UTF8')),'hex') AS fingerprint FROM supabase_migrations.schema_migrations m"
export const ledgerFingerprint='8736f198114f15ac1974e7ee95416b49769f10c9f53ffa2d3187073d4a3b98da'
export const capabilityFingerprint='2e8e464218ed5653269159e912fd4d0ff63e4dc50cedc83d9f29774f8319098b'
export const capabilitySql="SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(r.rolname,r.rolcanlogin,r.rolinherit,r.rolsuper,r.rolcreatedb,r.rolcreaterole,r.rolreplication,r.rolbypassrls,(SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,p.prosecdef,pg_get_userbyid(p.proowner),p.proconfig,p.proacl,p.prosrc) ORDER BY p.oid::regprocedure::text) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='private' AND has_function_privilege(r.oid,p.oid,'EXECUTE'))) ORDER BY r.rolname)::text,'UTF8')),'hex') AS fingerprint FROM pg_roles r WHERE r.rolname IN ('matching_contract_worker','photo_storage_backend','photo_ingress_backend','photo_ingress_cleanup')"
