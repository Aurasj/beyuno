// Fixed migration 53 only. Pure SQL construction; imports perform no I/O.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {approvedLedgers,ledgerRowsSql,noticeMigration} from '../linux-dev/schema.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
export const routines=['disclosure_notice_version()','disclosure_notice()','profile_disclosure_active(uuid,uuid)','disclosure_revision_at(uuid,timestamptz)']
const functionNames=routines.map(n=>n.split('(')[0])
export const upgradeOperations=Object.freeze(['ADVISORY_GATE','PRECONDITIONS','SNAPSHOT_DEFINITION','BEFORE_SNAPSHOT','CANDIDATE_FUNCTIONS','POSTCONDITIONS','LEDGER_INSERT','LEDGER_VERIFY','COMMIT'])
const operation=name=>{assert.ok(upgradeOperations.includes(name));return `select 'P53_OP_${name}';\n`}
export const marker='disclosure_notice_53_install_verified'
function expectedFunctions(original){
 return routines.map((sig,i)=>{
  const name=functionNames[i]
  const re=new RegExp('create (?:or replace )?function private\\.'+name+'\\([\\s\\S]*?as (\\$[a-z]*\\$)([\\s\\S]*?)\\1;','i')
  const body=original.match(re)?.[2];assert.ok(body,'P53_ORIGINAL_FUNCTION_MISSING')
  return `(${q('private.'+sig)},${q(body)},${i>=2},${q(i>=2?'v':'i')})`
 }).join(',')
}
export function installedFunctionsSql(source){
 return `IF EXISTS(SELECT 1 FROM (VALUES ${expectedFunctions(source)}) e(sig,body,definer,volatility)
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig) WHERE p.oid IS NULL OR p.prosrc IS DISTINCT FROM e.body
 OR p.proowner<>'postgres'::regrole OR p.prosecdef IS DISTINCT FROM e.definer OR p.provolatile::text<>e.volatility
 OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='sql')
 OR cardinality(p.proconfig) IS DISTINCT FROM 1 OR NOT(p.proconfig && ARRAY['search_path=','search_path=""'])
 OR EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner))
 THEN RAISE EXCEPTION 'P53_INSTALLED_FUNCTIONS'; END IF;`
}
export function upgradeSql(source,migrations,original){
 assert.equal(createHash('sha256').update(source).digest('hex'),noticeMigration.sha256,'P53_SOURCE_CHANGED')
 const ledgers=approvedLedgers(migrations)
 const expected=expectedFunctions(original)
 const ids=routines.map(s=>q('private.'+s)+'::regprocedure').join(',')
 const gate='select pg_advisory_xact_lock(2101,1);'
 assert.equal(source.split(gate).length,2);assert.match(source,/\ncommit;\s*$/)
 assert.equal(source.split('\nbegin;\n').length,2,'P53_TRANSACTION_BOUNDARY')
 const pre=`
DO $pre$ BEGIN
 IF current_database()<>'postgres' OR current_user<>'postgres' OR session_user<>'postgres'
 OR current_setting('role')<>'none' OR current_setting('standard_conforming_strings')<>'on'
 OR current_setting('server_version_num')::int/10000<>17
 OR current_setting('transaction_isolation')<>'serializable' THEN RAISE EXCEPTION 'P53_IDENTITY'; END IF;
 IF (${ledgerRowsSql}) IS DISTINCT FROM ${q(JSON.stringify(ledgers[1]))}::jsonb THEN RAISE EXCEPTION 'P53_START_LEDGER';END IF;
 IF EXISTS(SELECT 1 FROM (VALUES ${expected}) e(sig,body,definer,volatility)
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 WHERE p.oid IS NULL OR p.prosrc IS DISTINCT FROM e.body OR p.proowner<>'postgres'::regrole
 OR p.prosecdef IS DISTINCT FROM e.definer OR p.provolatile::text<>e.volatility
 OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='sql')
 OR cardinality(p.proconfig) IS DISTINCT FROM 1 OR NOT(p.proconfig && ARRAY['search_path=','search_path=""'])
 OR EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner))
 THEN RAISE EXCEPTION 'P53_START_FUNCTIONS'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.operational_boundary WHERE singleton AND NOT production_enabled)
 OR NOT EXISTS(SELECT 1 FROM private.beta_environment WHERE singleton AND NOT clean_initialized AND initialized_at IS NULL)
 THEN RAISE EXCEPTION 'P53_SEALS'; END IF;
END $pre$;
${operation('SNAPSHOT_DEFINITION')}
CREATE FUNCTION pg_temp.p53_snapshot() RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $snapshot$
DECLARE t record;h text;result jsonb:='{}';BEGIN
 FOR t IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN('auth','storage','public','private') AND c.relkind IN('r','p') ORDER BY 1,2 LOOP
 EXECUTE format('SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),''[]''::jsonb)::text,''UTF8'')),''hex'') FROM %I.%I t',t.nspname,t.relname) INTO h;
 result:=result||jsonb_build_object(t.nspname||'.'||t.relname,h);END LOOP;
 -- Only the four reviewed function bodies may change; all routine ACLs, owners,
 -- modes, defaults and settings (including privacy and photo functions) must stay.
 RETURN result||jsonb_build_object('routines',(SELECT jsonb_agg(
 CASE WHEN p.oid IN(${ids}) THEN to_jsonb(p)-'prosrc' ELSE to_jsonb(p) END ORDER BY p.oid)
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN('auth','storage','public','private')));
END $snapshot$;
${operation('BEFORE_SNAPSHOT')}
CREATE TEMP TABLE p53_before ON COMMIT DROP AS SELECT pg_temp.p53_snapshot() evidence;
`
 const post=`
${operation('POSTCONDITIONS')}
DO $post$ BEGIN
 ${installedFunctionsSql(source)}
 IF pg_temp.p53_snapshot() IS DISTINCT FROM (SELECT evidence FROM pg_temp.p53_before)
 THEN RAISE EXCEPTION 'P53_PRESERVATION'; END IF;
 IF private.disclosure_notice_version()<>'profile-disclosure-notice-v2' THEN RAISE EXCEPTION 'P53_VERSION';END IF;
END $post$;
${operation('LEDGER_INSERT')}
INSERT INTO supabase_migrations.schema_migrations(version,name,statements)
VALUES(${q(noticeMigration.version)},${q(noticeMigration.name)},ARRAY[${q(source)}]::text[]);
${operation('LEDGER_VERIFY')}
DO $ledger$ BEGIN IF (${ledgerRowsSql}) IS DISTINCT FROM ${q(JSON.stringify(ledgers[2]))}::jsonb THEN RAISE EXCEPTION 'P53_END_LEDGER'; END IF; END $ledger$;
`
 // Establish one MVCC snapshot before ANY query, including phase markers and
 // the advisory gate. Own writes remain visible to the preservation comparison;
 // unrelated concurrent commits cannot produce false fingerprint differences.
 // No table write privileges or role escalation are needed. Serialization errors
 // stop the whole transaction; callers never automatically retry.
 // Callback replacements preserve literal dollar tokens in the stored SQL.
 return source.replace('\nbegin;\n',()=> '\nbegin isolation level serializable;\n').replace(gate,()=>operation('ADVISORY_GATE')+gate+'\n'+operation('PRECONDITIONS')+pre+operation('CANDIDATE_FUNCTIONS')).replace(/\ncommit;\s*$/,()=> '\n'+post+operation('COMMIT')+`commit;\nselect '${marker}';\n`)
}
