// Extends only the existing owned disposable PG validator. No live target adapter.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {newScenario,createSql,clockSql} from '../linux-dev/scenario.mjs'
import {prepareOperational} from '../matching-operational.mjs'
import {solverDigest} from '../matching-shadow-precomputation.mjs'
import {sqlLiteral as q} from '../matching-worker-local-db.mjs'
import {chatRealtimeMigration as candidate} from '../linux-dev/schema.mjs'
import {upgradeSql,verifySql,marker} from './upgrade.mjs'
export const tenantDumpHash='f98beb234131e3295d2d7651607db5b79a754b7c745b1a853ba0e1b76f757c47'
// Read a built-in release artifact, not an imitation of realtime.send/authorize.
export const dumpCommand=['-c','set -eu; set -- /app/lib/realtime-*/priv/repo/tenant_db_dump_17.sql; test "$#" -eq 1; test -f "$1"; cat "$1"']
export function validateDump(dump){assert.equal(createHash('sha256').update(dump).digest('hex'),tenantDumpHash,'P54_NATIVE_DUMP_CHANGED')}
export async function validate54({sql,migrations,stage}){
 const source=readFileSync(new URL('../../supabase/pending-migrations/'+candidate.filename,import.meta.url),'utf8')
 stage('realtime54-native-prerequisites');sql(verifySql(source,migrations,{before:true}))
 stage('realtime54-upgrade-and-preservation');assert.ok(sql(upgradeSql(source,migrations)).endsWith(marker),'P54_INSTALL_ACK_MISSING')
 stage('realtime54-installed-readonly');assert.ok(sql(verifySql(source,migrations)).endsWith('chat_realtime_54_readonly_verified'))
 // All identities and matching authority below are created only in the new tmpfs DB.
 stage('realtime54-disposable-matching-fixtures');const s=newScenario('pair');s.status='pending'
 const scope=JSON.parse(sql('begin;'+createSql(s,await solverDigest())+'commit;'));Object.assign(s,scope);s.rounds=[s.root];s.status='ready'
 sql('begin;'+clockSql(s,false,true)+`select private.operational_freeze(${q(s.round)});commit;`)
 sql('begin;'+clockSql(s)+'commit;')
 const execute=async body=>sql('begin;set local role matching_contract_worker;'+body+'commit;')
 const prepared=await prepareOperational(s.round,{execute});assert.ok(prepared.publish,'P54_FIXTURE_PROPOSAL_REQUIRED')
 assert.equal(JSON.parse(await execute(prepared.publish)).status,'completed','P54_FIXTURE_PUBLICATION_REQUIRED')
 const pairs=JSON.parse(sql(`select coalesce(jsonb_agg(jsonb_build_object('cid',conversation_id,'a',user_low,'b',user_high)),'[]') from private.daily_matches where round_id=${q(s.round)};`))
 assert.equal(pairs.length,1,'P54_EXACT_FIXTURE_PAIR_REQUIRED');const f=pairs[0]
 stage('realtime54-native-authorization-and-dispatch')
 const settings=`do $$begin perform set_config('p54.cid',${q(f.cid)},false);perform set_config('p54.a',${q(f.a)},false);perform set_config('p54.b',${q(f.b)},false);perform set_config('p54.other',${q(s.users.find(u=>![f.a,f.b].includes(u.id)).id)},false);end$$;`
 const output=sql(settings+readFileSync(new URL('./disposable.sql',import.meta.url),'utf8'))
 assert.ok(output.endsWith('P54_SQL_TESTS_PASSED'),'P54_TEST_ACK_MISSING')
 return {candidate:candidate.sha256,tests:output.split('\n').filter(v=>/^P54_PASS_[A-Z0-9_]+$/.test(v)),nativeRealtime:'2.143.4 tenant SQL from pinned image',websocket_delivery:'not_tested'}
}
