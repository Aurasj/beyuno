// Reviewed test inventory. Never discover arbitrary *test.mjs files: legacy
// scripts authenticate a developer account and MUST NOT enter this inventory.
import {spawnSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {photoPreservation} from './private-photo/fixtures.mjs'
import {assertSixProtectedAccounts} from './matching-worker-local-db.mjs'
export const pureTests=[
 'account-privacy',
 'linux-dev',
 'linux-application-compatibility','linux-acceptance-infrastructure','linux-auth-infrastructure','linux-auth-live-gates','linux-auth-diagnostics',
 'linux-smoke-compatibility','linux-startup','linux-portability','chat-local','safety','safety-hooks','safety-routing','matching-shadow','matching-shadow-precomputation','matching-precomputation-research','matching-daily-expiration','matching-synthetic-publication',
 'acceptance-diagnostics','account-profile','auth-callback','auth-session','chat-disclosure','chat-progress','chat','daily-matching',
 'disclosure-enrollment','interests','login-logout','matching','matching-scenarios','matching-recent','matching-scalable','matching-blossom','matching-audit',
 'matching-worker','matching-operational','matching-automation','matching-beta-commands','messaging','navigation-fallbacks','onboarding-profile','onboarding-wizard',
 'password-recovery','peer-photo','photo-gallery-service','photo-service','preferences','preferences-page','participation-settings','private-photo',
 'profile-disclosure','profile-discovery-acceptance','profile-page','protected-routing','recovery-pages','relationship','reveal-progress','signup-flow','signup-validation',
].map(name=>`tests/${name}.test.mjs`)
export const databaseTests=[
 'matching-foundations-db','matching-safety-db','matching-admission-races','matching-lifecycle-db','messaging-db',
 'reveal-progress-db','profile-disclosure-db','interests-db','disclosure-enrollment-db',
 'matching-beta-db','matching-beta-account-db','matching-automation-db','matching-recovery-db','matching-canonical-db','matching-controls-db','matching-scoped-snapshot-db','matching-operational-db','matching-operational-boundaries-db',
].map(name=>`tests/${name}.test.mjs`)
export const mediaTests=['private-photo-storage','private-photo-gallery','connections-local','bilateral-photo-local','private-photo-gallery-order'].map(name=>`tests/${name}.test.mjs`)
export const browserTests=['daily-browser','chat-disclosure-browser','chat-progress-browser','disclosure-enrollment-browser','interests-browser','safety-browser','linux-auth-browser'].map(name=>`tests/${name}.test.mjs`)
export async function runBetaChecks(group){
 const groups={pure:pureTests,database:databaseTests,media:mediaTests,browser:browserTests}
 if(!groups[group])throw Error('explicit_check_group_required')
 const needsDatabase=['database','media'].includes(group)
 let before
 if(needsDatabase){assertSixProtectedAccounts();before=await photoPreservation();if(before.protected.users.count!==6)throw Error('protected_count_precondition')}
 const switches=group==='pure'?{}:group==='browser'?{
  // Development previews need an SDK-shaped configuration even with no .env.
  // These are deliberately invalid credentials. Browser routes deny API traffic.
  VITE_SUPABASE_URL:'http://127.0.0.1:56321',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_beyuno_offline_preview',
  RUN_DAILY_BROWSER:'1',RUN_CHAT_DISCLOSURE_BROWSER:'1',RUN_CHAT_PROGRESS_BROWSER:'1',RUN_DISCLOSURE_ONBOARDING_BROWSER:'1',RUN_INTERESTS_BROWSER:'1',RUN_SAFETY_BROWSER:'1',RUN_LINUX_AUTH_BROWSER:'1',
 }:{
  RUN_LOCAL_MATCHING_DB_TESTS:'1',PHOTO_STORAGE_TEST:'1',PHOTO_GALLERY_TEST:'1',CONNECTION_LOCAL_TEST:'1',PHOTO_REVEAL_TEST:'1',PHOTO_BROWSER_TEST:group==='media'?'1':'0',
 }
 const result=spawnSync(process.execPath,['--test','--test-reporter=tap','--test-concurrency=1',...groups[group]],{stdio:'inherit',timeout:1200000,windowsHide:true,env:{...process.env,...switches}})
 if(needsDatabase){
  const after=await photoPreservation()
  if(JSON.stringify(before)!==JSON.stringify(after)){
   const changed=Object.keys(before).filter(key=>JSON.stringify(before[key])!==JSON.stringify(after[key]))
   console.error(JSON.stringify({group,stage:'preservation',changed_groups:changed}))
   throw Error('protected_or_fixture_preservation_failed')
  }
 }
 console.log(JSON.stringify({group,stage:'finished',exit_code:result.status,signal:result.signal??null,process_error:result.error?.code??null,aggregate_preservation:needsDatabase?'passed':'not_applicable'}))
 if(result.status!==0||result.error)throw Error('reviewed_checks_failed')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2)
 try{if(args.length!==2||args[0]!=='--reviewed-local-checks')throw Error('explicit_check_group_required');await runBetaChecks(args[1])}
 catch{console.error('Reviewed checks stopped; inspect named tests. Do not reset or broadly clean.');process.exitCode=1}
}
