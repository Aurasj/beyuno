// Explicit terminal workflow; no HTTP impersonation or fixture-management endpoint.
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,unlink,rmdir,realpath} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {pathToFileURL,fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {createServer} from 'vite'
import {beginFixture,finishFixture,verifyProtected,LOCAL_APP,LIFETIME_MS} from './chat-local-fixture.mjs'

export function parseCommand(args) {
 if(args.length!==2||args[0]!=='--local-synthetic-chat'||args[1]!=='acceptance')throw Error('explicit_local_acceptance_required')
}
export async function restrictedDirectory() {
 const dir=await mkdtemp(join(tmpdir(),'dating-chat-'))
 try {
  if(process.platform!=='win32')throw Error('windows_owner_acl_required')
  const sid=execFileSync('whoami',['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-5-[\d-]+/)?.[0]
  assert.ok(sid)
  // Directory is empty until inheritance is removed and access is restricted.
  execFileSync('icacls',[dir,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`,'*S-1-5-18:(OI)(CI)F'],{stdio:'pipe'})
  const script=`$ErrorActionPreference='Stop'; $a=[System.IO.Directory]::GetAccessControl('${dir.replaceAll("'","''")}'); if(-not $a.AreAccessRulesProtected -or $a.Access.Count -ne 2){exit 1}; foreach($r in $a.Access){$s=$r.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value; if($s -notin @('${sid}','S-1-5-18') -or $r.AccessControlType -ne 'Allow' -or $r.FileSystemRights -ne 'FullControl'){exit 2}}`
  execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{stdio:'pipe'})
  return dir
 }catch(e){await rmdir(dir);throw e}
}
export async function localServer() {
 if(process.env.NODE_ENV==='production')throw Error('development_only')
 assert.equal(await realpath('.'),await realpath(fileURLToPath(new URL('..',import.meta.url))))
 const server=await createServer({server:{host:'127.0.0.1',port:5174,strictPort:true},logLevel:'silent'})
 try{await server.listen();return server}catch(e){await server.close();throw e}
}
async function main() {
 parseCommand(process.argv.slice(2))
 if(!process.stdin.isTTY)throw Error('interactive_owner_terminal_required')
 const dir=await restrictedDirectory(),credentials=join(dir,'credentials.txt'),recovery=join(dir,'recovery.json')
 let server,run,stopTimer,monitor,rl,stopping=false,monitoring=false,stop,reason='done',result,operationError,cleanupError
 try {
  server=await localServer()
  run=await beginFixture({onRegistered:async r=>writeFile(recovery,JSON.stringify({round:r.f.round,before:r.before}),{flag:'wx'})})
  const url=`${LOCAL_APP}/app/chat/${run.match.conversation}`
  await writeFile(credentials,run.pair.map((a,i)=>`Browser ${i?'B':'A'} — NEW synthetic account\n${url}\nEmail: ${a.email}\nPassword: ${a.password}\n`).join('\n')+'\nDo not save passwords. Close this file and both private browser sessions before cleanup.\n',{flag:'wx'})
  console.log(`LOCAL SYNTHETIC CHAT — actual Supabase RPCs, no mock transport.\nOpen this owner-restricted temporary file in Notepad: ${credentials}\nOpen two separate browser profiles (for example Edge InPrivate and Chrome Incognito). Two windows of the SAME private profile are not independent.\nUse each account only in its own browser. Open the chat URL, then log in normally. Do not save passwords.\nA sends; B clicks Refresh. B replies; A clicks Refresh. Verify opposite message alignment.\nPrivate fixture clock: 15 minutes remain until its immutable daily deadline. This is not wall-clock expiry evidence.\nClose the credentials file, log out and close BOTH private browser sessions. Type DONE here to verify and clean up.\nAutomatic cleanup begins after 15 minutes; Ctrl+C also requests cleanup. Do not forcibly terminate this process.\nRecovery descriptor (no password): ${recovery}`)
  const finished=new Promise(resolve=>{stop=why=>{if(!stopping){stopping=true;reason=why;resolve()}}})
  rl=createInterface({input:process.stdin,output:process.stdout})
  rl.on('line',line=>{if(line.trim().toLowerCase()==='done')stop('done');else console.log('Type DONE when both browsers are closed.')})
  rl.on('SIGINT',()=>stop('interrupt'));rl.on('close',()=>stop('input_closed'))
  stopTimer=setTimeout(()=>stop('time_limit'),LIFETIME_MS)
  monitor=setInterval(async()=>{if(stopping||monitoring)return;monitoring=true;try{await verifyProtected(run)}catch{stop('protected_change')}finally{monitoring=false}},15000)
  await finished
 }catch(error){operationError=error}finally{
  clearTimeout(stopTimer);clearInterval(monitor);rl?.close()
  // A locked credential file or server shutdown failure must NOT skip DB cleanup.
  try{await server?.close()}catch(e){cleanupError=e}
  try{await unlink(credentials)}catch(e){if(e.code!=='ENOENT')cleanupError??=e}
  try{if(run)result=await finishFixture(run)}catch(e){cleanupError=e}
  // On any cleanup failure retain the restricted descriptor for exact recovery.
  if(!cleanupError){await unlink(recovery).catch(e=>{if(e.code!=='ENOENT')throw e});await rmdir(dir)}
 }
 if(cleanupError)throw cleanupError
 if(operationError)throw operationError
 assert.notEqual(reason,'protected_change','protected_records_changed_stop')
 const {before,after,...safe}=result
 assert.deepEqual(before,after)
 console.log(JSON.stringify({...safe,stop_reason:reason},null,2))
 if(!safe.real_messages_from_both_members)process.exitCode=1
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{
 if(error.message?.includes('protected_records_changed'))console.error('Protected-data or cleanup verification failed. Acceptance stopped; no protected timestamps or records were restored. Investigate before another run.')
 console.error('Local chat acceptance stopped. No credentials or SQL are logged. If cleanup did not finish, retain the restricted recovery descriptor for exact-scope recovery; do not reset the database.');process.exitCode=1
})
