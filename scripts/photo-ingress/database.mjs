// Restricted direct PostgreSQL transport. No PostgREST exposure or arbitrary SQL.
export const backend='photo_ingress_backend',maintenance='photo_ingress_cleanup'
const signatures=['private.photo_ingress_command(text,uuid,uuid,uuid,jsonb)','private.photo_ingress_maintenance(text,uuid,jsonb)']
const codes=new Set(['INGRESS_SESSION_REJECTED','INGRESS_SCOPE_REJECTED','INGRESS_EXPIRED','INGRESS_CONFLICT','INGRESS_BUSY','INGRESS_RATE_LIMIT','INGRESS_INPUT_REJECTED','INGRESS_BATCH_REJECTED'])
export function createIngressDatabase(pool,{operator=false,ledger,sourceHash,approvedPrefixes=[ledger]}){
  const role=operator?maintenance:backend,login=operator?'beyuno_ingress_cleanup_login':'beyuno_ingress_login'
  let ready=false,poisoned=false
  pool.on('error',()=>{poisoned=true})
  async function transaction(work,readOnly=false){
    if(poisoned)throw Error('INGRESS_DATABASE_UNCONFIRMED')
    let c,committing=false
    const broken=()=>{poisoned=true}
    try{
      c=await pool.connect();c.on('error',broken)
      await c.query(readOnly?'BEGIN READ ONLY':'BEGIN')
      await c.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='8s'; SET LOCAL transaction_timeout='10s'")
      const value=await work(c)
      if(poisoned)throw Error('connection lost')
      if(readOnly)await c.query('ROLLBACK')
      else{committing=true;const r=await c.query('COMMIT');if(r.command!=='COMMIT')throw Error('uncertain commit')}
      return value
    }catch(e){
      if(committing)poisoned=true
      if(c)try{await c.query('ROLLBACK')}catch{poisoned=true}
      if(poisoned||!c)throw Error('INGRESS_DATABASE_UNCONFIRMED')
      if(['42501','PT409','PT429','22023'].includes(e.code)&&codes.has(e.message))throw Error(e.message)
      throw Error('INGRESS_DATABASE_UNCONFIRMED')
    }finally{if(c){c.removeListener('error',broken);c.release(poisoned)}}
  }
  async function command(op,id=null,p={},a=null,worker=false){
    if(!ready||(!worker&&operator))throw Error('INGRESS_DATABASE_UNCONFIRMED')
    return transaction(async c=>{
      await c.query(operator?'SET LOCAL ROLE photo_ingress_cleanup':'SET LOCAL ROLE photo_ingress_backend')
      const r=worker?await c.query('select private.photo_ingress_maintenance($1::text,$2::uuid,$3::jsonb) as value',[op,id,JSON.stringify(p)]):
        await c.query('select private.photo_ingress_command($1::text,$2::uuid,$3::uuid,$4::uuid,$5::jsonb) as value',[op,a?.user??null,a?.session??null,id,JSON.stringify(p)])
      if(r.rows?.length!==1)throw Error('invalid result')
      return r.rows[0].value
    },worker&&['summary','inspect'].includes(op))
  }
  const worker=(op,id,p)=>command(op,id,p,null,true)
  return {
    async check(){
      ready=false
      await transaction(async c=>{
        const {rows}=await c.query(`select current_database()='postgres' and current_user=$1 and session_user=$1 and current_setting('role')='none'
         and current_setting('server_version_num')::integer between 170000 and 179999
         and exists(select 1 from pg_stat_ssl where pid=pg_backend_pid() and ssl)
         and (select count(*)=2 and bool_and(not rolsuper and not rolinherit and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls
          and rolcanlogin=(rolname=$1)) from pg_roles where rolname in($1,$2))
         and (select count(*)=1 and bool_and(roleid=(select oid from pg_roles where rolname=$2) and not admin_option and not inherit_option and set_option)
          from pg_auth_members where member=(select oid from pg_roles where rolname=$1))
         and not exists(select 1 from pg_auth_members where member=(select oid from pg_roles where rolname=$2))
         and not pg_has_role($1,$2,'USAGE')
         and not exists(select 1 from pg_namespace where nspname in('public','private','auth','storage') and (has_schema_privilege($1,oid,'CREATE') or has_schema_privilege($2,oid,'CREATE')))
         and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in('public','private','auth','storage') and c.relkind in('r','p','v','m','f')
          and (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_table_privilege($2,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
         and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private'
          and (has_function_privilege($1,p.oid,'EXECUTE') or (has_function_privilege($2,p.oid,'EXECUTE') and not(p.oid=any(array(select to_regprocedure(s)::oid from unnest($3::text[]) s))))))
         and (select count(*)=cardinality($3::text[]) and bool_and(p.prosecdef and pg_get_userbyid(p.proowner)='postgres' and 'search_path=""'=any(p.proconfig)
          and has_function_privilege($2,p.oid,'EXECUTE')) from unnest($3::text[]) s join pg_proc p on p.oid=to_regprocedure(s)) as verified`,[login,role,operator?[signatures[1]]:signatures])
        if(rows?.length!==1||rows[0].verified!==true)throw Error('role mismatch')
        // This statement runs before SET ROLE; the LOGIN needs ledger SELECT only.
        const r=await c.query("select version,name,case when cardinality(statements)=1 then encode(sha256(convert_to(statements[1],'UTF8')),'hex') end as hash from supabase_migrations.schema_migrations order by version")
        if(!approvedPrefixes.some(expected=>JSON.stringify(r.rows.map((x,i)=>[x.version,x.name,expected[i]?.[2]?x.hash:null]))===JSON.stringify(expected))||r.rows[ledger.length-1]?.hash!==sourceHash)throw Error('ledger mismatch')
      },true)
      ready=true
    },
    time:a=>command('time',null,{},a),read:(id,a)=>command('read',id,{},a),
    reserve:j=>command('reserve',j.id,j,{user:j.user,session:j.session}),
    consume:(id,a)=>command('consume',id,{},a),
    beginChunk:(id,a,index,hash,bytes)=>command('begin',id,{index,hash,bytes},a),
    received:(id,a,index,hash)=>command('received',id,{index,hash},a),
    claim:(id,a)=>command('claim',id,{},a),
    assertProcessing:(id,a,fence)=>command('assert',id,{fence},a),
    photoIntent:(id,a,fence,hash)=>command('intent',id,{fence,hash},a),
    photo:(id,a,fence,name,args)=>command('photo',id,{fence,name,args},a),
    storage:(id,a,fence,action,key)=>command('storage',id,{fence,action,key},a),
    committed:(id,a,fence,result)=>command('committed',id,{fence,result},a),
    chunkUncertain:(id,index)=>worker('chunk_uncertain',id,{index}),
    terminate:(id,state)=>worker('terminate',id,{state}),
    cleanupClaim:id=>worker('cleanup_claim',id,{}),
    cleanup:(id,value,token)=>worker('cleanup_result',id,{value,token}),
    due:(_now,limit)=>worker('due',null,{limit}),
    summary:()=>worker('summary',null,{}),inspect:id=>worker('inspect',id,{}),
  }
}
