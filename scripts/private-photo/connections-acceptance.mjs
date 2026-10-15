// OWNER-INVOKED consolidated workflow. No selected-account or external-target mode.
import {spawn} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {homedir} from 'node:os'
import {join} from 'node:path'
export function parseConnectionsAcceptance(args){
 if(args.length!==2||args[0]!=='--local-synthetic-photos-connections'||args[1]!=='acceptance')throw Error('explicit_local_acceptance_required')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  parseConnectionsAcceptance(process.argv.slice(2));if(process.env.NODE_ENV==='production')throw Error('development_only')
  const child=spawn(process.execPath,['--test','--test-concurrency=1',...['bilateral-photo-local.test.mjs','connections-local.test.mjs'].map(f=>fileURLToPath(new URL('../../tests/'+f,import.meta.url)))],{windowsHide:true,stdio:'inherit',env:{...process.env,PHOTO_REVEAL_TEST:'1',CONNECTION_LOCAL_TEST:'1',PHOTO_BROWSER_TEST:'1',PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH??join(homedir(),'AppData','Local','ms-playwright')}})
  child.on('error',()=>{console.error('Local consolidated acceptance could not start.');process.exitCode=1})
  child.on('close',code=>{process.exitCode=code??1})
 }catch{console.error('Explicit local synthetic photo/Connection acceptance required.');process.exitCode=1}
}
