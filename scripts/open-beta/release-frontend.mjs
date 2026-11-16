// Local packaging gate. Never loads credentials, builds or deploys anything.
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {checkPublicEnvironment,checkOutput} from '../check-netlify-build.mjs'
const testMarker=/(?:^|_)(?:offline|synthetic|test|placeholder|example|dummy)(?:_|$)/i

export function checkReleasePublicConfiguration(env){
 checkPublicEnvironment(env)
 const key=env.VITE_SUPABASE_PUBLISHABLE_KEY
 if(testMarker.test(key))throw Error('RELEASE_TEST_KEY_REJECTED')
 return true
}
export function checkReleaseFrontend(dir,env){
 checkReleasePublicConfiguration(env)
 const result=checkOutput(dir)
 let keyFound=false
 const walk=p=>{for(const e of readdirSync(p,{withFileTypes:true})){
  const file=join(p,e.name)
  if(e.isDirectory())walk(file)
  else if(e.isFile()&&file.endsWith('.js')){
   const text=readFileSync(file,'utf8')
   if([...text.matchAll(/sb_publishable_[A-Za-z0-9_-]+/g)].some(([key])=>testMarker.test(key)))throw Error('RELEASE_TEST_DIST_REJECTED')
   keyFound ||= text.includes(env.VITE_SUPABASE_PUBLISHABLE_KEY)
  }
 }}
 walk(dir)
 if(!keyFound)throw Error('RELEASE_BUILD_KEY_MISMATCH')
 return result
}
