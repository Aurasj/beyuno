// Pure preparation. No SQL or scheduler is executed. No UTC offset hardcoding:
// existing SQL still owns Bucharest cutoff, eligibility, release and finalization.
const cloud='https://exampleprojectrefabc.supabase.co'
export function edgeSchedulePlan({matching=false,cleanup=false,privacy=false,push=false,email=false}={}){
 const selected=Object.entries({matching,cleanup,privacy,push,email}).filter(([,enabled])=>enabled)
 if([matching,cleanup,privacy,push,email].some(x=>typeof x!=='boolean'))throw Error('EDGE_SCHEDULE_REJECTED')
 return {activation:'not_authorized',maxMonthlyTicks:selected.reduce((n,[kind])=>n+(kind==='email'?8928:44640),0),
  jobs:selected.map(([kind])=>({name:'beyuno-edge-'+kind,schedule:kind==='email'?'*/5 * * * *':'* * * * *',
   url:cloud+'/functions/v1/beyuno-'+kind,method:'POST',body:'{}',
   vaultSecret:'beyuno_edge_'+kind+'_token',enabled:false,automaticRetry:false}))}
}
export function prepareEdgeScheduleSql(plan){
 if(JSON.stringify(plan)!==JSON.stringify(edgeSchedulePlan(Object.fromEntries(plan.jobs?.map(j=>[j.name.replace('beyuno-edge-',''),true])??[]))))throw Error('EDGE_SCHEDULE_REJECTED')
 // PostgreSQL 17 supports the local extension contracts; installation/privileges,
 // Vault ownership and actual project must be freshly verified before approval.
 const checks=`do $pre$ begin
 if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
 or current_setting('beyuno.edge_schedule_approved',true) is distinct from 'one-approved-installation'
 or not exists(select 1 from pg_extension where extname='pg_cron')
 or not exists(select 1 from pg_extension where extname='pg_net')
 then raise exception 'EDGE_SCHEDULE_APPROVAL_REQUIRED';end if;
end $pre$;\n`
 // pg_net persists decrypted Authorization headers in its queue. Never install
 // even inactive jobs if public/browser/restricted worker roles can read them.
 const access=`do $access$ begin
 if to_regclass('net.http_request_queue') is null or to_regclass('vault.decrypted_secrets') is null
 then raise exception 'EDGE_SCHEDULE_METADATA_UNVERIFIED';end if;
 if exists(select 1 from pg_class c, lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
 where c.oid in ('net.http_request_queue'::regclass,'vault.decrypted_secrets'::regclass)
 and a.grantee=0 and a.privilege_type='SELECT')
 or exists(select 1 from pg_roles r where (r.rolname in ('anon','authenticated') or r.rolname like 'beyuno_%' or r.rolname in
 ('matching_contract_worker','photo_storage_backend','photo_ingress_backend','photo_ingress_cleanup','push_delivery_backend','account_privacy_backend','safety_email_backend','privacy_retention_backend'))
 and (has_table_privilege(r.oid,'net.http_request_queue','SELECT') or has_table_privilege(r.oid,'vault.decrypted_secrets','SELECT')))
 then raise exception 'EDGE_SCHEDULE_SECRET_METADATA_EXPOSED';end if;
 end $access$;\n`
 return "begin;set local statement_timeout='5s';set local lock_timeout='2s';\n"+checks+access+plan.jobs.map(j=>`do $job$ declare job_id bigint;begin
 if exists(select 1 from cron.job where jobname='${j.name}') or (select count(*) from vault.decrypted_secrets where name='${j.vaultSecret}')<>1 then raise exception 'EDGE_SCHEDULE_SCOPE';end if;
 select cron.schedule('${j.name}','${j.schedule}',$command$select net.http_post(url:='${j.url}',headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='${j.vaultSecret}')),body:='{}'::jsonb,timeout_milliseconds:=40000);$command$) into job_id;
 perform cron.alter_job(job_id,active:=false);
end $job$;`).join('\n')+'\ncommit;\n'
}
