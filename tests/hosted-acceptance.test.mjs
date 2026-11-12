import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {acceptanceStages,hostedAcceptancePlan,verifyHostedEvidence} from '../scripts/hosted-acceptance.mjs'
const fixture=()=>({project:'exampleprojectrefabc',origin:'https://beyuno.example.invalid',aliases:['A','B'],source:'real-hosted-services',results:acceptanceStages.map(([id])=>({id,status:'not_run',evidence:[]}))})
test('one two-user plan covers the complete product and authorizes no operations',()=>{
 const plan=hostedAcceptancePlan();assert.equal(plan.execution,'not_authorized');assert.deepEqual(plan.aliases,['A','B'])
 assert.ok(plan.stages.every(s=>s.status==='not_run'));assert.equal(new Set(plan.stages.map(s=>s.id)).size,16)
 assert.ok(plan.requiredApprovals.includes('managed-erasure-evidence'));assert.ok(plan.requiredApprovals.includes('secret-isolation'))
})
test('mocked, incomplete, duplicated or evidence-free success never marks hosted acceptance complete',()=>{
 const report=fixture();assert.equal(verifyHostedEvidence(report).code,'HOSTED_ACCEPTANCE_INCOMPLETE')
 for(const patch of [{project:'local-linux'},{source:'mocked-chromium'},{aliases:['Alex','Mira']},{results:report.results.slice(1)},{results:report.results.map(()=>report.results[0])}])assert.throws(()=>verifyHostedEvidence({...report,...patch}))
 report.results[0].status='passed';assert.throws(()=>verifyHostedEvidence(report))
})
test('owner-recorded evidence cannot authorize activation or echo sensitive fields',()=>{
 const report=fixture();for(const row of report.results){row.status='passed';row.evidence=[row.id+'-redacted.json']}
 report.password='never-echo-this';const result=verifyHostedEvidence(report)
 assert.equal(result.code,'HOSTED_OBSERVATIONS_RECORDED');assert.equal(result.activation,'requires_separate_owner_approval')
 assert.doesNotMatch(JSON.stringify(result),/never-echo-this/)
 report.results[0].evidence=['https://example.com/token'];assert.throws(()=>verifyHostedEvidence(report))
})
test('prepared thresholds are independently reconciled with the authoritative SQL policy',async()=>{
 const source=await readFile(new URL('../supabase/migrations/20261015010000_conversation_reveal_progress.sql',import.meta.url),'utf8')
 assert.match(source,/required_total:=i\*5; required_each:=i\*2;/)
 const plan=acceptanceStages.find(([id])=>id==='discover')[1];assert.match(plan,/5\/10\/15\/20/);assert.match(plan,/2\/4\/6\/8/)
})
