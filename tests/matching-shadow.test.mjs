import test from 'node:test'
import assert from 'node:assert/strict'
import { projectSyntheticFairness, calendarDay } from '../scripts/matching-fairness-projection.mjs'
import { loadTs } from './load-ts.mjs'

const { buildCompatibilityGraph } = await loadTs('../src/matching/compatibility.ts')
const row = (roundDate, outcome, roundState = 'completed') => ({ roundDate, outcome, roundState,
  ...(outcome === 'published' ? { confirmedRelease: `fixture-release-${roundDate}` } : {}) })
const ledger = (rows, overrides = {}) => ({ baselineDate: '2026-03-22', roundDate: '2026-03-30', initialWaitingDays: 2, priorPublishedRoundDates:[], verifiedComplete: true, rows, ...overrides })
const sample = () => [row('2026-03-22','published'),row('2026-03-23','published'),row('2026-03-24','paused'),
  row('2026-03-25','withdrawn'),row('2026-03-26','eligible_unmatched','failed'),
  row('2026-03-27','active_overlap'),row('2026-03-28','eligible_unmatched'),row('2026-03-29','eligible_unmatched')]

test('synthetic finalized outcomes: publication resets, eligible-unmatched increments once, skips freeze', () => {
  const result = projectSyntheticFairness(ledger(sample()))
  assert.equal(result.waitingDays, 2)
  assert.equal(result.suggestFlexibility, true)
  assert.deepEqual(projectSyntheticFairness(ledger(sample())), result, 'retry is a pure recomputation, not another increment')
  for (const outcome of ['paused','not_enrolled','ineligible','withdrawn','active_overlap']) {
    assert.equal(projectSyntheticFairness(ledger([row('2026-03-22',outcome)], { roundDate:'2026-03-23' })).waitingDays, 2)
  }
  for (const roundState of ['failed','cancelled']) {
    assert.equal(projectSyntheticFairness(ledger([row('2026-03-22','eligible_unmatched',roundState)], { roundDate:'2026-03-23' })).waitingDays, 2)
  }
})

test('seven prior calendar round dates include D-7 and exclude D-8 across DST', () => {
  const result = projectSyntheticFairness(ledger(sample()))
  assert.equal(result.recentAssignments, 1)
  assert.equal(calendarDay('2026-03-30') - calendarDay('2026-03-23'), 7)
  assert.equal(calendarDay('2026-10-26') - calendarDay('2026-10-19'), 7)
  // A late release's wall clock never replaces its originating round date.
  const late = sample(); late[1].actualPublishedAt = '2026-03-23T19:59:59Z'
  assert.deepEqual(projectSyntheticFairness(ledger(late)), result)
  assert.equal(projectSyntheticFairness(ledger([row('2026-03-22','paused')],
    {roundDate:'2026-03-23',priorPublishedRoundDates:['2026-03-21']})).recentAssignments,1,'pre-baseline publication still counts in its window')
})

test('missing integrity/history, duplicate outcomes and proposed/unreleased assignments fail closed', () => {
  assert.throws(() => projectSyntheticFairness(ledger(sample(), { verifiedComplete:false })), /integrity/)
  assert.throws(() => projectSyntheticFairness(ledger(sample(), { priorPublishedRoundDates:undefined })), /integrity/)
  assert.throws(() => projectSyntheticFairness(ledger(sample(), { priorPublishedRoundDates:Array(1) })), /Invalid/)
  assert.throws(() => projectSyntheticFairness(ledger(sample().slice(1))), /Missing/)
  assert.throws(() => projectSyntheticFairness(ledger([...sample(),sample()[0]])), /Duplicate/)
  const proposed=sample(); proposed[0].roundState='snapshot_ready'
  assert.throws(() => projectSyntheticFairness(ledger(proposed)), /Nonfinal/)
  const unreleased=sample(); delete unreleased[0].confirmedRelease
  assert.throws(() => projectSyntheticFairness(ledger(unreleased)), /confirmed release/)
  assert.throws(() => calendarDay('2026-02-30'), /Invalid/)
})

function user(id, overrides = {}) {
  return { id, name:id, age:30, gender:'non_binary', onboardingCompleted:true, preferencesCompleted:true,
    preferences:{ preferred_genders:['non_binary'],min_age:20,max_age:40,relationship_intention:'long_term' },
    matchingActive:true,hasActiveDailyMatch:false,safetyExcluded:false,waitingDays:0,
    dailyMatchDays:[],blockedIds:[],connectionIds:[],previousMatchIds:[],...overrides }
}
function edges(a,b) { return buildCompatibilityGraph([a,b],'fixture-round',calendarDay('2026-03-30')).graph.edges }
test('shadow compatibility fixtures preserve reciprocal categories, inclusive ages and bilateral intent consent', () => {
  const a=user('a'), b=user('b')
  assert.equal(edges(a,b).length,1)
  assert.equal(edges(a,{...b,gender:'prefer_not_to_say'}).length,0)
  assert.equal(edges({...a,preferences:{...a.preferences,preferred_genders:['prefer_not_to_say']}},{...b,gender:'prefer_not_to_say'}).length,1)
  assert.equal(edges(a,{...b,age:40}).length,1)
  assert.equal(edges(a,{...b,age:41}).length,0)
  const expanded={...a,temporaryAgeRange:{approved:true,roundId:'fixture-round',min_age:18,max_age:45}}
  assert.equal(edges(expanded,{...b,age:41}).length,1)
  assert.equal(edges({...expanded,temporaryAgeRange:{...expanded.temporaryAgeRange,roundId:'yesterday'}},{...b,age:41}).length,0)
  const casual={...b,preferences:{...b.preferences,relationship_intention:'casual'}}
  const consent={approved:true,roundId:'fixture-round'}
  assert.equal(edges(a,casual).length,0)
  assert.equal(edges({...a,temporaryIntentionFlexibility:consent},casual).length,0)
  assert.equal(edges({...a,temporaryIntentionFlexibility:consent},{...casual,temporaryIntentionFlexibility:consent}).length,1)
  assert.equal(edges(a,{...b,preferences:{...b.preferences,relationship_intention:'figuring_out'}}).length,1)
})

test('synthetic blocks/history/Connections exclude pairs; fairness projects into unchanged engine inputs', () => {
  for (const field of ['blockedIds','connectionIds','previousMatchIds']) {
    assert.equal(edges(user('a'),user('b',{[field]:['a']})).length,0)
  }
  const fairness=projectSyntheticFairness(ledger(sample()))
  const graph=buildCompatibilityGraph([user('a',{waitingDays:fairness.waitingDays,dailyMatchDays:fairness.dailyMatchDays})],'fixture-round',calendarDay('2026-03-30')).graph
  assert.equal(graph.vertices[0].waitingDays,2)
  assert.equal(graph.vertices[0].recentMatchCount,1)
  assert.deepEqual(graph.edges,[],'eligible with no compatible candidate is still represented')
})

test('oversized synthetic pools reject the whole graph, never truncate or benchmark the solver', () => {
  assert.throws(() => buildCompatibilityGraph(Array.from({length:129},(_,i)=>user(`fixture-${i}`)),'fixture-round'), /128/)
})
