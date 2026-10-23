// Adapted from the reviewed privacy installer. Never runs on import.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {inspectFresh} from '../linux-fresh.mjs'
import {rejectOverrides,ROOT} from '../linux-fresh/policy.mjs'
import {assertReceipts} from '../linux-dev/runtime.mjs'
import {noticeMigration,approvedLedgers,ledgerRowsSql} from '../linux-dev/schema.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
import {upgradeSql,marker,installedFunctionsSql} from './upgrade.mjs'
export async function main(args){
 let stage='preconditions',dispatch='not_reached'
 try{
  assert.ok(args.length===1&&['--install','--verify-read-only'].includes(args[0]))
  assert.equal(process.platform,'linux');assert.equal(process.getuid(),1000)
  assert.equal(process.cwd(),ROOT);assert.ok(process.stderr.isTTY);rejectOverrides(process.env)
  stage='source_identity'
  const source=readFileSync('supabase/pending-migrations/'+noticeMigration.filename,'utf8')
  stage='runtime_identity';const {docker,migrations}=await inspectFresh()
  stage='runtime_receipts';assertReceipts(docker.identity)
  const original=migrations.find(m=>m.name==='20261015040000_informed_disclosure_enrollment.sql').data.toString()
  stage='sql_construction';const installation=upgradeSql(source,migrations,original)
  const readOnly=args[0]==='--verify-read-only'
  // No token-minting/public enrollment calls in verification.
  const input=readOnly?`begin read only;
   do $verify$ begin
   ${installedFunctionsSql(source)}
   if current_database()<>'postgres' or current_user<>'postgres' or session_user<>'postgres' or current_setting('role')<>'none'
   or current_setting('server_version_num')::int/10000<>17
   or (${ledgerRowsSql}) is distinct from ${q(JSON.stringify(approvedLedgers(migrations)[2]))}::jsonb
   or private.disclosure_notice_version()<>'profile-disclosure-notice-v2'
   or not exists(select 1 from private.operational_boundary where singleton and not production_enabled)
   or not exists(select 1 from private.beta_environment where singleton and not clean_initialized and initialized_at is null)
   then raise exception 'P53_VERIFY';end if;end $verify$;
   rollback;select 'disclosure_notice_53_readonly_verified';`:installation
  const expected=readOnly?'disclosure_notice_53_readonly_verified':marker
  const command=docker.psqlCommand(readOnly?'beyuno_notice53_verify':'beyuno_notice53_install')
  stage='sql_execution';dispatch='attempted'
  const r=spawnSync(command.file,[...command.args,'-v','VERBOSITY=verbose'],{cwd:command.cwd,env:command.env,input,encoding:'utf8',timeout:120000,maxBuffer:1024*1024,stdio:['pipe','pipe','pipe']})
  assert.ok(!r.error&&!r.signal&&r.status===0)
  stage='commit_acknowledgment';assert.equal(String(r.stdout??'').trim().split(/\r?\n/).at(-1),expected)
  console.log(JSON.stringify({code:readOnly?'NOTICE53_READONLY_VERIFIED':'NOTICE53_INSTALLED',ledger:53,...(!readOnly?{existingData:'unchanged_in_install_transaction'}:{})}))
  return 0
 }catch{
  console.error(JSON.stringify({code:'NOTICE53_NOT_CONFIRMED',stage,sql_dispatch:dispatch,action:'stop_preserve_evidence_obtain_read_only_reconciliation'}));return 1
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)process.exitCode=await main(process.argv.slice(2))
