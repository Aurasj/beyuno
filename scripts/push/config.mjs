// Local file validation only. No Docker, SQL, scheduling or provider requests.
import assert from 'node:assert/strict'
import {readFileSync,fstatSync,openSync,closeSync,constants,realpathSync} from 'node:fs'
import {dirname} from 'node:path'
import {rejectCredentialLocation,verifyOwnerDirectory} from '../local-credentials.mjs'
import {validateKeys} from './delivery.mjs'
export const localDevelopmentSubject='https://beyuno.invalid/local-development'
export async function loadPushKeys(file){
 assert.equal(realpathSync(file),file)
 await rejectCredentialLocation(dirname(file));await verifyOwnerDirectory(dirname(file))
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW)
 try{
  const s=fstatSync(fd)
  assert.ok(s.isFile()&&s.nlink===1&&s.uid===1000&&(s.mode&0o7777)===0o600&&s.size<4096)
  return validateKeys(JSON.parse(readFileSync(fd,'utf8')))
 }finally{closeSync(fd)}
}
export function pushDependencyInfo(){
 const installed=JSON.parse(readFileSync(new URL('../../node_modules/web-push/package.json',import.meta.url),'utf8'))
 const manifest=JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8'))
 const lock=JSON.parse(readFileSync(new URL('../../package-lock.json',import.meta.url),'utf8'))
 assert.equal(installed.version,'3.6.7');assert.equal(manifest.dependencies['web-push'],installed.version)
 assert.equal(lock.packages['node_modules/web-push'].version,installed.version)
 const [major,minor]=process.versions.node.split('.').map(Number)
 assert.ok(major>22||major===22&&minor>=12,'SUPPORTED_NODE_REQUIRED')
 return {node:process.version,web_push:installed.version}
}
