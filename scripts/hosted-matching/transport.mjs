// Hosted matching only. No owner credentials, Data API or local Docker fallback.
import {readFile} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {databaseEndpoint,databaseTrust,databaseCaPath} from '../serverless/postgres.mjs'

export const project = 'exampleprojectrefabc'
export const login = 'beyuno_matching_edge_login'
const worker = 'matching_contract_worker'
const functions = [
  'private.matching_automation_tick(uuid)',
  'private.operational_claim(uuid,uuid,text)',
  'private.operational_store(uuid,uuid,bigint,bigint,uuid,jsonb)',
  'private.operational_publish(uuid,uuid,bigint,bigint,uuid)',
  'private.operational_reconcile(uuid)',
  'private.operational_finalize(uuid)',
  'private.matching_record_failure(uuid,bigint,bigint,text)',
]
export async function hostedConfig(env, read = readFile) {
  try { databaseEndpoint({host:env.BEYUNO_MATCHING_HOST,user:env.BEYUNO_MATCHING_USER,mode:env.BEYUNO_MATCHING_CONNECTION_MODE,port:env.BEYUNO_MATCHING_PORT},login) } catch { throw Error('HOSTED_CONFIGURATION_REJECTED') }
  if (typeof env.BEYUNO_MATCHING_PASSWORD !== 'string' || env.BEYUNO_MATCHING_PASSWORD.length < 20
    || !isAbsolute(databaseCaPath(env.BEYUNO_MATCHING_CONNECTION_MODE,env.BEYUNO_MATCHING_CA_FILE) ?? '')
    || Object.keys(env).some(key => key.startsWith('PG'))
    || env.NODE_TLS_REJECT_UNAUTHORIZED === '0'||env.NODE_EXTRA_CA_CERTS||env.NODE_USE_ENV_PROXY
    ||Object.keys(env).some(k=>/^(https?|all|no)_proxy$/i.test(k))) throw Error('HOSTED_CONFIGURATION_REJECTED')
  const ca = await read(databaseCaPath(env.BEYUNO_MATCHING_CONNECTION_MODE,env.BEYUNO_MATCHING_CA_FILE), 'utf8')
  try { databaseTrust(ca,env.BEYUNO_MATCHING_CONNECTION_MODE) } catch { throw Error('HOSTED_CA_REJECTED') }
  return {
    ...databaseEndpoint({host:env.BEYUNO_MATCHING_HOST,user:env.BEYUNO_MATCHING_USER,mode:env.BEYUNO_MATCHING_CONNECTION_MODE,port:env.BEYUNO_MATCHING_PORT},login),
    password: env.BEYUNO_MATCHING_PASSWORD,
    ssl: {ca, rejectUnauthorized: true, servername: env.BEYUNO_MATCHING_HOST},
    application_name: 'beyuno_hosted_matching', connectionTimeoutMillis: 5000,
    query_timeout: 20000, keepAlive: true,
    options: '-c statement_timeout=15000 -c lock_timeout=5000 -c transaction_timeout=15000',
  }
}

// The read-only connection check needs catalogs only, never access to private data
// or the migration ledger. Ledger/source verification remains an admin release gate.
const identitySql = `select current_database()='postgres'
 and current_setting('server_version_num')::int between 170000 and 179999
 and current_user=$1 and session_user=$1 and current_setting('role')='none'
 and exists(select 1 from pg_stat_ssl where pid=pg_backend_pid() and ssl)
 and exists(select 1 from pg_roles where rolname=$1 and rolcanlogin and not rolinherit
   and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
 and exists(select 1 from pg_roles where rolname=$2 and not rolcanlogin and not rolinherit
   and not rolsuper and not rolcreatedb and not rolcreaterole and not rolreplication and not rolbypassrls)
 and (select count(*)=1 and bool_and(r.rolname=$2 and not m.admin_option and not m.inherit_option and m.set_option)
   from pg_auth_members m join pg_roles r on r.oid=m.roleid
   where m.member=(select oid from pg_roles where rolname=$1))
 and not pg_has_role($1,$2,'USAGE')
 and not exists(select 1 from pg_auth_members where member=(select oid from pg_roles where rolname=$2))
 and not exists(select 1 from pg_namespace where nspname in ('public','private','auth','storage')
   and (has_schema_privilege($1,oid,'CREATE') or has_schema_privilege($2,oid,'CREATE')))
 and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname in ('public','private','auth','storage') and c.relkind in ('r','p','v','m','f')
   and (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     or has_table_privilege($2,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
 and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='private' and has_function_privilege($2,p.oid,'EXECUTE')
   and not (p.oid=any(array(select to_regprocedure(s)::oid from unnest($3::text[]) s))))
 and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='private' and has_function_privilege($1,p.oid,'EXECUTE'))
 and (select count(*)=7 and bool_and(p.prosecdef and pg_get_userbyid(p.proowner)='postgres'
   and 'search_path=""'=any(p.proconfig) and has_function_privilege($2,p.oid,'EXECUTE'))
   from unnest($3::text[]) s join pg_proc p on p.oid=to_regprocedure(s)) as verified`

export function createHostedTransport(client) {
  let verified = false, uncertain = false, active = false
  const onError = () => { uncertain = true; verified = false }
  client.on('error', onError)
  async function transaction(work, readOnly = false) {
    if (uncertain) throw Error('HOSTED_OUTCOME_UNCERTAIN')
    if (active || (!verified && !readOnly)) throw Error('HOSTED_TRANSPORT_NOT_READY')
    active = true
    let commitSent = false
    try {
      await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN')
      const result = await work(client)
      if (uncertain) throw Error('connection_lost')
      if (readOnly) await client.query('ROLLBACK')
      else {
        commitSent = true
        const receipt = await client.query('COMMIT')
        if (receipt.command !== 'COMMIT') throw Error('commit_not_confirmed')
      }
      if (uncertain) throw Error('connection_lost')
      return result
    } catch {
      if (commitSent) uncertain = true
      try { await client.query('ROLLBACK') } catch { uncertain = true }
      if (uncertain) throw Error('HOSTED_OUTCOME_UNCERTAIN')
      throw Error('HOSTED_TRANSACTION_FAILED')
    } finally { active = false }
  }
  return {
    transaction,
    get uncertain() { return uncertain },
    async check() {
      verified = false
      await transaction(async connection => {
        const result = await connection.query(identitySql, [login, worker, functions])
        if (result.rows.length !== 1 || result.rows[0].verified !== true) throw Error('identity')
        await connection.query('SET LOCAL ROLE matching_contract_worker')
        const role = await connection.query('select current_user=$1 and session_user=$2 as verified', [worker, login])
        if (role.rows.length !== 1 || role.rows[0].verified !== true) throw Error('role')
      }, true)
      if (uncertain) throw Error('HOSTED_OUTCOME_UNCERTAIN')
      verified = true
      return {status: 'HOSTED_MATCHING_CONNECTION_VERIFIED', publication: 'not_dispatched'}
    },
  }
}
