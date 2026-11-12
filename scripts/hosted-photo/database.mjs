// Fixed parameterized photo RPCs only, under the existing NOLOGIN capability.
const role='photo_storage_backend',login='beyuno_photo_login'
const specs={
  photo_status:['uuid'],photo_read:['uuid'],photo_prepare:['uuid','uuid','text','text','bigint','text','integer'],
  photo_apply:['uuid','uuid'],photo_abort:['uuid','uuid'],photo_debt:['uuid','uuid'],
  photo_deleted:['uuid','uuid','uuid'],photo_finish:['uuid','uuid'],photo_recovery_list:[],
  photo_gallery_status:['uuid'],photo_gallery_read:['uuid','integer'],
  photo_gallery_prepare:['uuid','uuid','text','text','bigint','text','integer','jsonb'],
  photo_peer_gallery:['uuid','uuid'],photo_peer_read:['uuid','uuid','uuid'],
}
const signatures=Object.entries(specs).map(([name,types])=>`private.${name}(${types.join(',')})`)
const checkSql=`select current_database()='postgres' and current_user=$1 and session_user=$1
 and current_setting('role')='none' and current_setting('server_version_num')::int between 170000 and 179999
 and exists(select 1 from pg_stat_ssl where pid=pg_backend_pid() and ssl)
 and exists(select 1 from pg_roles where rolname=$1 and rolcanlogin and not rolinherit and not rolsuper
  and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
 and exists(select 1 from pg_roles where rolname=$2 and not rolcanlogin and not rolinherit and not rolsuper
  and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
 and (select count(*)=1 and bool_and(r.rolname=$2 and not m.admin_option and not m.inherit_option and m.set_option)
  from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1))
 and not exists(select 1 from pg_auth_members where member=(select oid from pg_roles where rolname=$2))
 and not pg_has_role($1,$2,'USAGE')
 and not exists(select 1 from pg_namespace where nspname in ('public','private','auth','storage')
  and (has_schema_privilege($1,oid,'CREATE') or has_schema_privilege($2,oid,'CREATE')))
 and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('private','public','auth','storage') and c.relkind in ('r','p','v','m','f')
  and (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   or has_table_privilege($2,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
 and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='private' and (has_function_privilege($1,p.oid,'EXECUTE') or
   (has_function_privilege($2,p.oid,'EXECUTE') and not(p.oid=any(array(select to_regprocedure(s)::oid from unnest($3::text[]) s))))))
 and (select count(*)=14 and bool_and(p.prosecdef and pg_get_userbyid(p.proowner)='postgres'
  and 'search_path=""'=any(p.proconfig) and has_function_privilege($2,p.oid,'EXECUTE'))
  from unnest($3::text[]) s join pg_proc p on p.oid=to_regprocedure(s)) as verified`

export function createCloudPhotoDatabase(pool, authorize) {
  let checked=false,uncertain=false
  pool.on('error',()=>{uncertain=true})
  async function transaction(work,readonly=false) {
    if(uncertain)throw Error('photo_database_outcome_unconfirmed')
    let c
    try{c=await pool.connect()}catch{uncertain=true;throw Error('photo_database_outcome_unconfirmed')}
    let commit=false
    const broken=()=>{uncertain=true}
    c.on('error',broken)
    try{
      await c.query(readonly?'BEGIN READ ONLY':'BEGIN')
      const value=await work(c)
      if(uncertain)throw Error('connection_lost')
      if(readonly)await c.query('ROLLBACK')
      else{commit=true;const result=await c.query('COMMIT');if(result.command!=='COMMIT')throw Error('commit_unconfirmed')}
      return value
    }catch(e){
      if(commit)uncertain=true
      try{await c.query('ROLLBACK')}catch{uncertain=true}
      if(uncertain)throw Error('photo_database_outcome_unconfirmed')
      if(['42501','PT409','22023'].includes(e.code))throw Error('database_'+e.code)
      throw Error('photo_database_failed')
    }finally{c.removeListener('error',broken);c.release(uncertain)}
  }
  async function dispatch(c,name,args){
    await c.query("SET LOCAL ROLE photo_storage_backend; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s'; SET LOCAL transaction_timeout='15s'")
    const r=await c.query(`select private.${name}(${specs[name].map((t,i)=>`$${i+1}::${t}`).join(',')}) as value`,args)
    if(r.rows?.length!==1)throw Error('photo_database_result')
    return r.rows[0].value
  }
  return {
    get ready(){return checked&&!uncertain},
    async check({inspectRecovery=true}={}){
      checked=false
      await transaction(async c=>{
        const r=await c.query(checkSql,[login,role,signatures])
        if(r.rows?.length!==1||r.rows[0].verified!==true)throw Error('photo_role_rejected')
        if(inspectRecovery){
          const pending=await dispatch(c,'photo_recovery_list',[])
          if(!Array.isArray(pending)||pending.length!==0)throw Error('photo_recovery_review_required')
        }
      },true)
      checked=true
    },
    async call(name,...args){
      if(uncertain)throw Error('photo_database_outcome_unconfirmed')
      if(!checked||!Object.hasOwn(specs,name)||name==='photo_recovery_list'||args.length!==specs[name].length)throw Error('photo_database_contract')
      // No owner id comes from HTTP inputs: every operation must match the fresh
      // verified request actor. Cleanup after lost authorization stops safely.
      const actor=await authorize()
      if(!actor||actor!==args[0])throw Error('database_42501')
      return transaction(c=>dispatch(c,name,args))
    },
  }
}
