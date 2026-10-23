import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {runInNewContext} from 'node:vm'
import ts from 'typescript'
import {loadTs} from './load-ts.mjs'
const require=createRequire(import.meta.url)
const returnPaths=await loadTs('../src/auth/return-path.ts')
const source=ts.transpileModule(await readFile(new URL('../src/pages/SafetyPage.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
const privacySource=ts.transpileModule(await readFile(new URL('../src/pages/AccountPrivacyPage.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
function render(auth,location={pathname:'/app/safety',search:''},privacy=false){
 const exports={};runInNewContext(privacy?privacySource:source,{exports,require:name=>{
  if(name==='react-router-dom')return{Link:'a',Navigate:'redirect',Outlet:'content',useLocation:()=>location}
  if(name==='../auth/useAuth')return{useAuth:()=>auth}
  if(name==='../auth/return-path')return returnPaths
  if(name==='../privacy/PrivacyControls')return{PrivacyControls:'privacy-controls'}
  if(name==='../components/AuthLayout')return{AuthLayout:'layout'}
  if(name==='../components/LogoutButton')return{LogoutButton:'logout'}
  if(name.endsWith('.css')||name==='../lib/supabase'||name.startsWith('../safety/')||name==='../chat/chat-contract')return{}
  return require(name)
 }});return privacy?exports.AccountPrivacyPage():exports.SafetyAccess()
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
const conversation='00000000-0000-4000-8000-000000000007'
test('Safety preserves only the exact conversation query through the Login redirect',()=>{
 const location={pathname:'/app/safety',search:'?conversation='+conversation}
 const anon=render({isLoading:false,recovery:'none',user:null},location)
 assert.equal(anon.props.to,'/login')
 assert.equal(anon.props.state.returnTo,location.pathname+location.search)
 assert.equal(find(anon,'content'),null)
 assert.equal(returnPaths.destinationWithReturnPath('/app/today',anon.props.state.returnTo),location.pathname+location.search)
 const error=render({isLoading:false,error:true},location)
 assert.equal(find(error,'a').props.state.returnTo,anon.props.state.returnTo)
})
test('invalid or additional Safety parameters are discarded before Login',()=>{
 for(const search of ['?conversation=invalid','?conversation='+conversation+'&next=https://outside.invalid',
  '?conversation='+conversation+'&conversation='+conversation,'?CONVERSATION='+conversation,'?conversation=%61'+conversation.slice(1)]){
  const anon=render({isLoading:false,recovery:'none',user:null},{pathname:'/app/safety',search})
  assert.equal(anon.props.state.returnTo,'/app/safety')
 }
})
test('Account Privacy remains authenticated and retains its own Login destination',()=>{
 const location={pathname:'/account-privacy',search:''}
 for(const auth of [{isLoading:true},{isLoading:false,error:true},{isLoading:false,user:null,recovery:'none'}]){
  const tree=render(auth,location,true)
  assert.equal(find(tree,'privacy-controls'),null)
  if(!auth.isLoading&&!auth.error){assert.equal(tree.props.to,'/login');assert.equal(tree.props.state.returnTo,'/account-privacy')}
  if(auth.error)assert.equal(find(tree,'a').props.state.returnTo,'/account-privacy')
 }
 const signedIn={isLoading:false,user:{id:'synthetic'},recovery:'none'}
 assert.ok(find(render(signedIn,location,true),'privacy-controls'))
 for(const recovery of ['active','blocked']){
  const tree=render({...signedIn,recovery},location,true)
  assert.equal(tree.props.to,'/reset-password');assert.equal(find(tree,'privacy-controls'),null)
 }
})
