import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import ts from 'typescript'
import { loadTs } from './load-ts.mjs'
import { enumerateOptima } from '../scripts/matching-oracle.mjs'
import blossom from '../src/matching/vendor/blossom.js'

const graphModule = await loadTs('../src/matching/graph.ts')
const objectives = await loadTs('../src/matching/objectives.ts')
const { solveMaximumMatching: solve } = await loadTs('../src/matching/scalable-solver.ts')
const { solveMaximumMatching: exact } = await loadTs('../src/matching/solver.ts')
const { simulateMatching } = await loadTs('../src/matching/engine.ts')
const { createTwelveUserDemo } = await loadTs('../src/matching/demo-fixture.ts')
function graph(ids, edges) { return { vertices: ids.map(id => ({ id, waitingDays: 0 })), edges } }
const pairGraph = () => graph(['a','b','z'], [['a','b']])
function freeze(value) { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(freeze) } return value }
function compare(input) {
  const expected = enumerateOptima(input)
  const result = { pairs: expected.pairs, waitingDaysServed: expected.waiting, recentMatchesServed: expected.recent, scarcityScore: expected.scarcity }
  assert.deepEqual(exact(input), result)
  assert.deepEqual(solve(freeze(input)), result)
  assert.deepEqual(solve({ vertices: [...input.vertices].reverse(), edges: [...input.edges].reverse().map(([a,b]) => [b,a]) }), result)
  return result
}

test('audit: truncated mates cannot silently drop vertices that have edges', () => {
  const prepared = graphModule.prepareGraph(pairGraph())
  for (const mate of [[], [-1], Array(2), [undefined,undefined], null]) assert.throws(() => objectives.validateAndScore(prepared,mate), /Invalid matching/)
  assert.deepEqual(objectives.validateAndScore(prepared,[1,0]).pairs, [['a','b']])
  assert.deepEqual(objectives.validateAndScore(prepared,[1,0,-1]).pairs, [['a','b']])
  const later = graphModule.prepareGraph(graph(['a','b','c','d'], [['c','d']]))
  assert.throws(() => objectives.validateAndScore(later,[-1,-1]), /Invalid matching/)
})

test('audit: sparse exclusion and preferred-gender lists fail explicitly even for inactive users', () => {
  const base = createTwelveUserDemo()[0]
  for (const field of ['blockedIds','connectionIds','previousMatchIds']) {
    for (const matchingActive of [true,false]) assert.throws(() => simulateMatching([{ ...base, matchingActive, [field]: Array(1) }], 'audit'), /Invalid synthetic exclusion/)
  }
  assert.throws(() => simulateMatching([{ ...base, preferences: { ...base.preferences, preferred_genders: Array(1) } }], 'audit'), /Invalid permanent/)
})

test('audit: canonical oracle compares raw ID tuples, not JSON escaping or delimiters', () => {
  const ids = ['a','aa','a"','a\\','a\n','é']
  const edges = ids.flatMap((a,i) => ids.slice(i+1).map(b => [a,b]))
  assert.deepEqual(compare(graph(ids,edges)).pairs, [['a','a\n'],['a"','a\\'],['aa','é']])
})

test('audit: malformed graph records, holes and ambiguous edge forms fail', () => {
  for (const input of [undefined, {vertices: Array(1),edges:[]}, {vertices:[{}],edges:[]}, graph(['a','a'],[]), graph([' '],[]), { ...pairGraph(),edges:Array(1) }, { ...pairGraph(),edges:[['a','b','z']] }, { ...pairGraph(),edges:['ab'] }, { ...pairGraph(),edges:[['a','a']] }, { ...pairGraph(),edges:[['a','b'],['b','a']] }, { ...pairGraph(),edges:[['a','missing']] }]) assert.throws(() => solve(input))
  assert.throws(() => simulateMatching(Array(1),'audit'))
})

test('audit: invalid synthetic records and histories fail rather than disappearing from the pool', () => {
  const base = createTwelveUserDemo()[0]
  const patches = [{ id: '' },{ id: undefined },{gender:'unknown'},{age:NaN},{age:121},{waitingDays:-1},{waitingDays:0.1},
    {dailyMatchDays:[1,1]},{dailyMatchDays:Array(1)},{dailyMatchDays:[-1]},{dailyMatchDays:[0.1]},
    {previousMatchIds:[base.id]},{previousMatchIds:['x','x']},
    ...[{relationship_intention:'invalid'},{min_age:40,max_age:20},{preferred_genders:['unknown']}].map(p => ({preferences:{...base.preferences,...p}}))]
  for (const patch of patches) assert.throws(() => simulateMatching([{...base,matchingActive:false,...patch}],'audit',8))
  assert.throws(() => simulateMatching(Array.from({length:129},(_,i) => ({...base,id:String(i)})),'audit'), /128/)
})

test('audit: disconnected odd components, isolates and overlapping triangles compare all objectives', () => {
  for (const [ids,edges] of [
    [[],[]], [['solo'],[]],
    [['a','b','c','d','e','f','g','h'], [['a','b'],['b','c'],['a','c'],['c','d'],['d','e'],['c','e'],['f','g']]],
    [['a','b','c','d','e','f','g','h','i'], [['a','b'],['a','c'],['b','c'],['b','d'],['c','e'],['d','e'],['d','f'],['e','g'],['f','g'],['g','h']]],
  ]) {
    const input = graph(ids,edges)
    input.vertices.forEach((v,i) => { v.waitingDays = i === 2 ? Number.MAX_SAFE_INTEGER - 100 : i; v.recentMatchCount = i % 8 })
    compare(input)
  }
})

// Exhaustive edge-subset verifier for raw weighted core tests, independent of
// application encoding, subset-reference solver and fairness oracle.
function weightedOracle(edges, maximumCardinality) {
  let best = { count: 0, weight: 0n }
  function visit(i, used, count, weight) {
    if (maximumCardinality ? count > best.count || count === best.count && weight > best.weight : weight > best.weight) best = {count,weight}
    for (let j=i;j<edges.length;j++) {
      const [a,b,w] = edges[j]
      if (used.has(a) || used.has(b)) continue
      used.add(a); used.add(b); visit(j+1,used,count+1,weight+w); used.delete(a); used.delete(b)
    }
  }
  visit(0,new Set(),0,0n)
  return best
}
test('audit: raw core matches independent signed/zero/huge weighted oracle under edge permutations', () => {
  let seed = 0x14abc123
  const random = () => (seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 2**32
  for (let trial=0;trial<40;trial++) {
    const edges=[]
    for(let a=0;a<7;a++) for(let b=a+1;b<7;b++) if(random()<0.55) edges.push([a,b,trial % 5 === 0 ? 0n : BigInt(Math.floor(random()*11)-5)*(1n << 180n)+BigInt(trial%3)])
    for(const mode of [false,true]) {
      const expected=weightedOracle(edges,mode)
      for(const ordered of [edges,[...edges].reverse().map(([a,b,w]) => [b,a,w])]) {
        const mate=blossom(freeze(ordered),mode)
        let weight=0n,count=0
        mate.forEach((j,i) => {
          if(j === -1) return
          assert.equal(mate[j],i); assert.notEqual(i,j)
          const edge=edges.find(([a,b]) => a===i && b===j || a===j && b===i)
          assert.ok(edge)
          if(i<j) {count++;weight+=edge[2]}
        })
        assert.equal(weight,expected.weight,`trial ${trial}, mode ${mode}`)
        if(mode) assert.equal(count,expected.count)
      }
    }
  }
})

test('audit: exact radix bounds and edge sums agree with independently enumerated matching scores', () => {
  const input=graph(['a','b','c','d','e'],[['a','b'],['a','c'],['b','c'],['c','d'],['d','e']])
  input.vertices.forEach((v,i) => {v.waitingDays=i;v.recentMatchCount=7-i})
  const prepared=graphModule.prepareGraph(input), encoded=objectives.encodeObjectives(prepared)
  const n=5n,B=1n<<5n,C=(n*n+1n)*B,D=(7n*n+1n)*C
  assert.ok(n*n*B+(B-1n)<C)
  assert.ok(7n*n*C+n*n*B+(B-1n)<D)
  for(const row of enumerateOptima(input).solutions) {
    let actual=0n,tie=0n
    for(const pair of row.pairs) {
      const rank=encoded.findIndex(([i,j]) => prepared.vertices[i].id===pair[0] && prepared.vertices[j].id===pair[1])
      actual+=encoded[rank][2];tie+=1n<<BigInt(encoded.length-1-rank)
    }
    assert.equal(actual,BigInt(row.waiting)*D+BigInt(14*row.pairs.length-row.recent)*C+BigInt(row.scarcity)*B+tie)
  }
  compare(input)
})

test('audit: each conflicting fairness priority wins over its lower-priority alternatives', () => {
  const input=graph(['a','b','c','d','e'],[['a','b'],['a','c'],['b','c'],['c','d'],['d','e']])
  assert.deepEqual(compare(structuredClone(input)).pairs,[['a','b'],['d','e']], 'scarcity then canonical IDs')
  input.vertices[4].recentMatchCount=7
  assert.ok(!compare(structuredClone(input)).pairs.flat().includes('e'), 'recent assignments beat scarcity')
  input.vertices[4].waitingDays=1
  assert.ok(compare(structuredClone(input)).pairs.flat().includes('e'), 'one waiting day beats seven recent assignments')
  input.vertices.forEach(v=>{v.recentMatchCount=7})
  assert.equal(compare(input).pairs.length,2, 'cardinality beats fewer recent assignments')
  const huge=1n<<200n
  const edges=[[0,1,-huge],[1,2,huge],[2,3,-huge]]
  assert.deepEqual(blossom(edges,true),[1,0,3,2], 'core cardinality wins even with arbitrarily worse total weight')
  assert.deepEqual(blossom(edges,false),[-1,2,1,-1])
})

test('audit: engine results reconcile with independently recomputed counts, edges and scores', () => {
  const users=freeze(createTwelveUserDemo())
  const result=simulateMatching(users,'consistency')
  const byId=new Map(users.map(u=>[u.id,u])), matched=new Set(result.pairs.flat())
  assert.equal(matched.size,result.pairs.length*2)
  assert.equal(result.matchedUsers,matched.size)
  assert.equal(result.formedPairs,result.pairs.length)
  assert.equal(result.unmatched.length+matched.size,users.length)
  assert.equal(result.coveragePercentage,matched.size/users.length*100)
  assert.equal(result.fairness.waitingDaysServed,[...matched].reduce((sum,id)=>sum+byId.get(id).waitingDays,0))
  assert.equal(result.fairness.recentMatchesServed,0)
  assert.equal(result.fairness.scarcityScore,[...matched].reduce((sum,id)=>sum+12-(byId.get(id).gender==='man'?5:7),0))
  for(const pair of result.pairs) for(const [a,b] of [pair,[...pair].reverse()]) {
    const self=byId.get(a),other=byId.get(b)
    assert.ok(self.preferences.preferred_genders.includes(other.gender))
    assert.ok(other.age>=self.preferences.min_age && other.age<=self.preferences.max_age)
    assert.equal(self.preferences.relationship_intention,other.preferences.relationship_intention)
  }
  assert.deepEqual(simulateMatching(users,'consistency'),result)
})

// Test-only CommonJS compilation permits fault injection without adding a public
// production injection API or altering imported modules for other tests.
async function injectedModule(path, dependencies) {
  const source=await readFile(new URL(path,import.meta.url),'utf8')
  const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2023}})
  const exports={}
  vm.runInNewContext(outputText,{exports,require: name => {
    assert.ok(Object.hasOwn(dependencies,name),`Unexpected dependency ${name}`)
    return dependencies[name]
  }})
  return exports
}
test('audit: encoding/core exceptions and inconsistent output abort the adapter and engine', async () => {
  const {buildCompatibilityGraph}=await loadTs('../src/matching/compatibility.ts')
  const sentinel=new Error('test-only injected failure')
  for(const fault of ['encoding','throw','truncated','asymmetric']) {
    const adapter=await injectedModule('../src/matching/scalable-solver.ts',{
      './graph':graphModule,
      './objectives':fault==='encoding' ? {...objectives,encodeObjectives:()=>{throw sentinel}} : objectives,
      './vendor/blossom.js':{__esModule:true,default:()=>{if(fault==='throw') throw sentinel;return fault==='truncated'?[]:[1,-1]}},
    })
    const engine=await injectedModule('../src/matching/engine.ts',{'./compatibility':{buildCompatibilityGraph},'./scalable-solver':adapter})
    const users=freeze(createTwelveUserDemo()),before=JSON.stringify(users)
    assert.throws(()=>engine.simulateMatching(users,'fault'),fault==='throw'||fault==='encoding'?error=>error===sentinel:/Invalid matching/)
    assert.equal(JSON.stringify(users),before)
  }
})
