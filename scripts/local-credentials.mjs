// Empty files/directories are verified before any credential is written.
import assert from 'node:assert/strict'
import {mkdtemp,chmod,lstat,open,rmdir,realpath} from 'node:fs/promises'
import {constants} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,relative,isAbsolute,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
export async function rejectCredentialLocation(dir,{canonical=realpath,git=execFileSync,repo=fileURLToPath(new URL('../',import.meta.url))}={}) {
 const path=await canonical(dir),root=await canonical(repo),part=relative(root,path)
 const inside=part===''||(part!=='..'&&!part.startsWith('..'+sep)&&!isAbsolute(part))
 assert.ok(!inside,'repository_credentials_forbidden')
 try {
  const env={PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_OPTIONAL_LOCKS:'0'}
  for(const key of ['SystemRoot','COMSPEC','PATHEXT','TEMP','TMP'])if(process.env[key])env[key]=process.env[key]
  git('git',['-C',path,'rev-parse','--absolute-git-dir'],{encoding:'utf8',env,stdio:['ignore','pipe','pipe']})
 }catch(e){
  if(e.status===128&&/not a git repository/i.test(String(e.stderr)))return
  throw Error('credential_git_location_unverifiable')
 }
 throw Error('git_repository_credentials_forbidden')
}
export async function verifyOwnerDirectory(dir) {
 const s=await lstat(dir)
 assert.ok(s.isDirectory()&&!s.isSymbolicLink(),'credential_directory_required')
 if(process.platform==='linux')assert.ok(s.uid===process.getuid()&&(s.mode&0o7777)===0o700,'owner_only_directory_required')
 else if(process.platform!=='win32')throw Error('supported_owner_permissions_required')
}
export async function writeRestrictedFile(file,data) {
 await rejectCredentialLocation(dirname(file))
 await verifyOwnerDirectory(dirname(file))
 const h=await open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600)
 try {
  const s=await h.stat()
  assert.ok(s.isFile()&&s.nlink===1,'credential_regular_file_required')
  if(process.platform==='linux')assert.ok(s.uid===process.getuid()&&(s.mode&0o7777)===0o600,'owner_only_file_required')
  await h.writeFile(data)
 }finally{await h.close()}
}
export async function restrictedDirectory() {
 await rejectCredentialLocation(tmpdir())
 const dir=await mkdtemp(join(tmpdir(),'dating-chat-'))
 try {
  if(process.platform==='linux'){await chmod(dir,0o700);await verifyOwnerDirectory(dir);return dir}
  if(process.platform!=='win32')throw Error('supported_owner_permissions_required')
  const sid=execFileSync('whoami',['/user','/fo','csv','/nh'],{encoding:'utf8'}).match(/S-1-5-[\d-]+/)?.[0]
  assert.ok(sid)
  // Directory is empty until inheritance is removed and access is restricted.
  execFileSync('icacls',[dir,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`,'*S-1-5-18:(OI)(CI)F'],{stdio:'pipe'})
  const script=`$ErrorActionPreference='Stop'; $a=[System.IO.Directory]::GetAccessControl('${dir.replaceAll("'","''")}'); if(-not $a.AreAccessRulesProtected -or $a.Access.Count -ne 2){exit 1}; foreach($r in $a.Access){$s=$r.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value; if($s -notin @('${sid}','S-1-5-18') -or $r.AccessControlType -ne 'Allow' -or $r.FileSystemRights -ne 'FullControl'){exit 2}}`
  execFileSync(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{stdio:'pipe'})
  return dir
 }catch(e){await rmdir(dir);throw e}
}
