import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import {loadTs} from './load-ts.mjs'
const require=createRequire(import.meta.url)
const source=ts.transpileModule(await readFile(new URL('../src/pages/SafetyPage.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
function render(auth){
 const exports={};runInNewContext(source,{exports,require:name=>{
  if(name==='react-router-dom')return{Link:'a',Navigate:'redirect',Outlet:'content',useLocation:()=>({pathname:'/app/safety'})}
  if(name==='../auth/useAuth')return{useAuth:()=>auth}
  if(name==='../components/AuthLayout')return{AuthLayout:'layout'}
  if(name==='../components/LogoutButton')return{LogoutButton:'logout'}
  if(name.endsWith('.css')||name==='../lib/supabase'||name.startsWith('../safety/')||name==='../chat/chat-contract')return{}
  return require(name)
 }});return exports.SafetyAccess()
}
function find(node,type){if(!node||typeof node!=='object')return null;if(node.type===type)return node;for(const c of [node.props?.children].flat(Infinity)){const value=find(c,type);if(value)return value}return null}
test('appeal access uses central auth, hides content while loading, and preserves the ordinary Login return contract',()=>{
 assert.equal(find(render({isLoading:true}),'content'),null)
 const anon=render({isLoading:false,recovery:'none',user:null});assert.equal(anon.props.to,'/login');assert.equal(anon.props.state.returnTo,'/app/safety')
 const error=render({isLoading:false,error:true});assert.equal(find(error,'content'),null)
})
test('safety remains available to a signed-in user without onboarding assumptions; recovery stays isolated',()=>{
 const base={user:{id:'synthetic'},session:{access_token:'synthetic'},isLoading:false,recovery:'none'}
 assert.ok(find(render(base),'content'))
 assert.equal(render({...base,recovery:'active'}).props.to,'/reset-password')
})
test('new return destinations are exact internal paths, never arbitrary URLs or consent bypasses',async()=>{
 const {safeReturnPath,destinationWithReturnPath}=await loadTs('../src/auth/return-path.ts')
 assert.equal(safeReturnPath('/app/safety'),'/app/safety');assert.equal(safeReturnPath('/app/moderation'),'/app/moderation')
 for(const value of ['https://outside.invalid','//outside.invalid','/app/safety?target=another','/app/safety/../profile'])assert.equal(safeReturnPath(value),null)
 assert.equal(destinationWithReturnPath('/onboarding','/app/moderation'),'/onboarding')
})
