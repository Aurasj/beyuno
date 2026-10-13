import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {localBoundary,modelDays} from '../scripts/matching-daily-expiration-model.mjs'
import {parseDailyCommand} from '../scripts/matching-daily-expiration.mjs'
import {decodeManifest,hash} from '../scripts/matching-worker-core.mjs'
test('fixed-expiration CLI rejects implicit/remote/arbitrary identity arguments',()=>{
 for(const a of [[],['acceptance'],['--synthetic-daily-expiration','publish'],['--synthetic-daily-expiration','acceptance','postgres://cloud.invalid']])assert.throws(()=>parseDailyCommand(a))
 assert.doesNotThrow(()=>parseDailyCommand(['--synthetic-daily-expiration','acceptance']))
})
test('fixed-expiration CLI refuses remote Docker before creating fixtures',()=>{
 const r=spawnSync(process.execPath,['scripts/matching-daily-expiration.mjs','--synthetic-daily-expiration','acceptance'],{encoding:'utf8',env:{...process.env,DOCKER_HOST:'tcp://cloud.invalid:2375'},timeout:5000})
 assert.equal(r.status,1);assert.match(r.stderr,/remote_docker_override_rejected/)
})
test('deadline policy is bound in manifest and unknown policies fail closed',()=>{
 const d={schema:'shadow-v1',policy:'phase-2.4-shadow',deadline_policy:'invented',candidates:[],edges:[],eligible_count:0,roster_count:0,capacity:26}
 const payload_text=JSON.stringify(d);assert.throws(()=>decodeManifest({payload_text,digest:hash(payload_text)}),/deadline_policy/)
})
test('Bucharest boundaries use summer/winter IANA offsets and calendar DST durations',()=>{
 assert.equal(new Date(localBoundary('2027-07-01')).toISOString(),'2027-07-01T17:00:00.000Z')
 assert.equal(new Date(localBoundary('2027-01-01')).toISOString(),'2027-01-01T18:00:00.000Z')
 assert.equal(modelDays('2027-03-27',[180],{leadSeconds:0})[0].fixed_seconds,82620)
 assert.equal(modelDays('2027-10-30',[180],{leadSeconds:0})[0].fixed_seconds,89820)
})
test('consecutive delayed days no longer inherit the previous fixed activation lead',()=>{
 const days=modelDays('2027-07-01',[180,0,0,0,0,0,0])
 assert.deepEqual(days.map(d=>(d.fixed_activation-localBoundary(d.date))/1000),[190,10,10,10,10,10,10])
 assert.deepEqual(days.map(d=>d.legacy_delay_seconds),[190,200,210,220,230,240,250])
 assert.ok(days.every(d=>d.fixed_expiration===localBoundary(new Date(Date.parse(d.date+'T00:00:00Z')+86400000).toISOString().slice(0,10))))
})
test('variable independent delays and DST preserve fixed expiry and nonoverlap',()=>{
 for(const start of ['2027-03-26','2027-10-29']) {
  const days=modelDays(start,[180,240,120,60])
  assert.deepEqual(days.map(d=>(d.fixed_activation-localBoundary(d.date))/1000),[190,250,130,70])
  assert.ok(days.slice(1).every((d,i)=>d.fixed_activation>=days[i].fixed_expiration))
 }
})
