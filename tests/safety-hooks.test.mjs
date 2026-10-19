import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'
import {randomUUID} from 'node:crypto'
import ts from 'typescript'
const code=ts.transpileModule(await readFile(new URL('../src/safety/safety-hooks.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
const wait=()=>new Promise(r=>setTimeout(r,0))
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}}
function harness(name){
 const slots=[],listeners=new Map();let index=0,jobs=[]
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>v===b[i])
 const react={
  useRef(v){const i=index++;return slots[i]??(slots[i]={current:v})},
  useState(v){const i=index++;if(!slots[i])slots[i]={value:v};return[slots[i].value,value=>{slots[i].value=value}]},
  useCallback(fn,deps){const i=index++;if(!same(slots[i]?.deps,deps))slots[i]={deps,fn};return slots[i].fn},
  useEffect(fn,deps){const i=index++;if(!same(slots[i]?.deps,deps)){slots[i]?.cleanup?.();slots[i]={deps};jobs.push(()=>{slots[i].cleanup=fn()})}},
 }
 const exports={}
 runInNewContext(code,{exports,require:()=>react,AbortController,queueMicrotask,crypto:{randomUUID},window:{addEventListener:(n,f)=>listeners.set('w'+n,f),removeEventListener:n=>listeners.delete('w'+n)},document:{visibilityState:'visible',addEventListener:(n,f)=>listeners.set('d'+n,f),removeEventListener:n=>listeners.delete('d'+n)}})
 return {render(...args){index=0;const value=exports[name](...args);const effects=jobs;jobs=[];for(const f of effects)f();return value},dispose(){for(const s of slots)s?.cleanup?.()},focus(){listeners.get('wfocus')?.()}}
}
test('resource switching hides old evidence synchronously and ignores an uncancellable late response',async()=>{
 const first=deferred(),second=deferred(),a=()=>first.promise,b=()=>second.promise,h=harness('useSafetyResource')
 h.render(a);await wait();let resource=h.render(b);assert.equal(resource.value,null);await wait()
 first.resolve({private:'old context'});await wait();resource=h.render(b);assert.equal(resource.value,null)
 second.resolve({private:'current context'});await wait();resource=h.render(b);assert.equal(resource.value.private,'current context')
 h.dispose()
})
test('focus refresh clears cached evidence; denial cannot redisplay stale values',async()=>{
 let deny=false;const load=async()=>{if(deny)throw Error('denied');return{evidence:'synthetic context'}},h=harness('useSafetyResource')
 h.render(load);await wait();assert.equal(h.render(load).value.evidence,'synthetic context')
 deny=true;h.focus();assert.equal(h.render(load).value,null);await wait();const next=h.render(load);assert.equal(next.value,null);assert.equal(next.error,true);h.dispose()
})
test('duplicate clicks cannot send twice; an ambiguous retry preserves the request ID',async()=>{
 const h=harness('useSafetyAction'),pending=deferred(),ids=[];let action=h.render()
 const work=id=>{ids.push(id);return pending.promise}
 const one=action.run(['report','synthetic'],work),two=action.run(['report','synthetic'],work)
 assert.equal(await two,false);assert.equal(ids.length,1)
 pending.reject(Error('ambiguous network response'));assert.equal(await one,false)
 action=h.render();assert.equal(action.failed,true)
 await action.run(['report','synthetic'],async id=>{ids.push(id)})
 assert.equal(ids[0]===ids[1],true)
 await h.render().run(['report','changed'],async id=>{ids.push(id)});assert.equal(ids[1]!==ids[2],true);h.dispose()
})
test('unmount aborts a pending decision and discards late success',async()=>{
 const h=harness('useSafetyAction'),pending=deferred();let signal
 const run=h.render().run(['decision'],async(_id,s)=>{signal=s;await pending.promise})
 h.dispose();assert.equal(signal.aborted,true);pending.resolve();assert.equal(await run,false)
})
