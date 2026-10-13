import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {parseCommand} from './readiness-244.mjs'
import {EpochClockModel,wallAuthorization} from './clock-model-244.mjs'
test('readiness runner rejects absent mode, production targets and extra arguments before Docker',()=>{
 for(const args of [[],['run'],['--isolated-d2-readiness','cleanup'],['--isolated-d2-readiness','run','postgres://cloud.invalid']])assert.throws(()=>parseCommand(args),/explicit_readiness_lab_required/)
})
test('readiness runner rejects remote Docker before any lab work',()=>{
 const r=spawnSync(process.execPath,['research/atomic-publication-lab/readiness-244.mjs','--isolated-d2-readiness','run'],{env:{...process.env,DOCKER_HOST:'tcp://cloud.invalid:2375'},encoding:'utf8',timeout:5000})
 assert.equal(r.status,1);assert.match(r.stderr,/remote_override_rejected/)
})
test('wall clock expiry can resurrect on a backward step and shorten after a forward step',()=>{
 assert.equal(wallAuthorization(0,86400),false);assert.equal(wallAuthorization(0,86300),true)
 assert.equal(wallAuthorization(0,86400),false,'physical t=100 can map to wall 86400 after a step')
})
test('monotonic model uses elapsed seconds, latches expiration and rejects a different boot',()=>{
 const m=new EpochClockModel({utc:200,monotonic:10,boot:'one'})
 assert.equal(m.projectedUtc(86409),86599);assert.equal(m.authorize({monotonic:86409,boot:'one'}),true)
 assert.equal(m.authorize({monotonic:86410,boot:'one'}),false)
 assert.equal(m.authorize({monotonic:86409,boot:'one'}),false)
 assert.equal(new EpochClockModel({utc:0,monotonic:0,boot:'one'}).authorize({monotonic:1,boot:'two'}),false)
})
