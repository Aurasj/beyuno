// Future live inventory: these paths are declarations, never discovered or imported.
import {createHash} from 'node:crypto'
export const PROJECT='beyuno-linux-fresh'
export const API='http://127.0.0.1:56321'
export const APP='http://localhost:5173'
export const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function freeze(value){if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value)}return value}
const base={prerequisites:['verified-runtime-approval','matching-verified-clean-smoke','no-pending-operation','zero-auth-and-fixtures','unchanged-schema-and-seals','local-network-isolation-reviewed'],
 cleanup:['stop-browser-dispatch','close-contexts','exact-storage-delete-and-absence-proof','exact-local-mail-teardown','exact-owned-application-teardown','exact-auth-session-audit-teardown','independent-zero-baseline-and-catalog-verification'],
 abort:['unexpected-identity-or-artifact','beta-or-publication-change','unknown-dispatch','timeout-or-signal','missing-or-incomplete-cleanup-proof'],
 uncertainty:'retain-global-lock-and-journal; separate owner reconciliation and cleanup approval; never reset'}
const definitions=[
 ['auth',[],2,['signup','confirm-email','login','logout','invalid-login','unconfirmed-login','reload','recover','recovery-reload','reset-password'],['account'],['Auth users/identities/sessions/refresh tokens/audit','trigger-created profile/legal/safety/origin rows','local confirmation and recovery mail; audit evidence retained']],
 ['profile',['auth'],2,['signup','confirm-email','login','onboarding','edit-profile','preferences','interests'],['account','disclosure'],['own onboarding/profile/preferences/interests','automatic disclosure notice-session writes']],
 ['matching',['profile'],4,['signup','confirm-email','login','onboarding','preferences','interests','enroll','registered-round','participation','synthetic-tick'],['account','disclosure','round','match'],['registered synthetic scopes only','own admission/participation/snapshots/fairness/rounds; no production admission']],
 ['chat',['matching'],3,['signup','confirm-email','login','registered-round','message','decision','finalize','end'],['account','round','match','message','connection'],['synthetic conversation messages/nonces/votes/receipts','scoped expiration and Connections']],
 ['disclosure',['chat'],3,['signup','confirm-email','login','registered-round','enroll','withdraw','message','photo-approval'],['account','round','match','message','disclosure','photo-approval'],['notice/enrollment history and receipts','own version-bound photo approvals; no implicit photo release']],
 ['photos',['disclosure'],3,['signup','confirm-email','login','registered-round','enroll','message','photo-approval','photo-change'],['account','round','match','message','disclosure','photo-approval','photo-asset','storage-object'],['own generated images/private Storage objects/photo operation ledger','service startup/recovery requires its own reviewed approval']],
 ['safety',['photos'],4,['signup','confirm-email','login','registered-round','message','report','block','grant-fixture-moderator','moderate','appeal'],['account','round','match','message','report','sanction','appeal','moderator','notice'],['two synthetic members and two synthetic moderators only','exact reports/audit/notices/outbox/sanctions/appeals; no external mail']],
 ['resilience',['safety'],4,['signup','confirm-email','login','registered-round','message','cancel-request','interrupt-worker'],['account','round','match','message'],['same scoped mutations; intentional uncertainty must leave persistent blockers','recovery is a separately authorized operation']],
]
const cases={
 auth:['age-terms-validation','signup-local-mail','confirmation-callback','unconfirmed-login-denied','password-login','local-logout','session-persistence-reload','recovery-links'],
 profile:['onboarding-resume','complete-onboarding','profile-edit','preferences','interests','cross-account-denial'],
 matching:['eligible-ineligible','sealed-uninitialized-controls','registered-round-only','cutoff-dst','daily-outcomes','pause-resume'],
 chat:['membership-denial','bidirectional-messaging','nonce-replay','pagination','decision-expiration','connections-end'],
 disclosure:['notice-explicit-choice','milestone-0-4','unequal-contributions','withdrawal','bilateral-photo-choice','stale-grant-denial'],
 photos:['private-bucket-denial','normalized-synthetic-images','gallery-change','exact-byte-delivery','revoke-replace','physical-cleanup'],
 safety:['report-vs-block','synthetic-moderator-only','bounded-audited-context','suspension-ban','independent-appeal','no-relationship-resurrection'],
 resilience:['concurrent-intents','lost-acknowledgment','cancelled-request','worker-interruption','persistent-interlock','separate-cleanup-proof'],
}
export const groups=freeze(definitions.map(([id,dependsOn,maxAccounts,actions,resourceKinds,mutations])=>({...base,id,dependsOn,maxAccounts,actions,resourceKinds:[...resourceKinds,'mail-message'],mutations,cases:cases[id],
 driver:`tests/linux-e2e/${id}.e2e.mjs`,driverImplemented:id==='auth',implemented:id==='auth',creates:{accounts:maxAccounts,namespace:'lxe2e.<run UUID>.<slot>@linux-fresh.invalid',resources:[...resourceKinds,'mail-message']}})))
export const manifestDigest=hash(groups)
export function groupById(id){const group=groups.find(g=>g.id===id);if(!group)throw Error('GROUP_REJECTED');return group}
export function assertDriverPath(group,path){if(path!==group.driver||!/^tests\/linux-e2e\/[a-z]+\.e2e\.mjs$/.test(path))throw Error('DRIVER_REJECTED')}
export function parseCommand(args){
 if(args[0]!=='--fresh-synthetic-linux-e2e')throw Error('INVOCATION_REJECTED')
 if(args.length===2&&['plan','status'].includes(args[1]))return {command:args[1]}
 if([5,8].includes(args.length)&&['run','cleanup','observe','inspect-runtime'].includes(args[1])){
  const group=groupById(args[2])
  if(args[3]!==`--owner-authorize=${args[1]}:${group.id}`||!/^--reviewed=[a-f0-9]{64}$/.test(args[4]))throw Error('APPROVAL_REQUIRED')
  if(['observe','inspect-runtime'].includes(args[1])&&group.id!=='auth')throw Error('AUTH_ONLY_OBSERVATION')
  const result={command:args[1],group:group.id,reviewed:args[4].slice('--reviewed='.length),ownerAuthorized:`${args[1]}:${group.id}`}
  if(args.length===8){
   if(args[1]!=='run'||group.id!=='auth'||!/^--catalog-reviewed=[a-f0-9]{64}$/.test(args[5])||!/^--runtime-reviewed=[a-f0-9]{64}$/.test(args[6])||args[7]!=='--owner-isolation-reviewed')throw Error('ENROLLMENT_APPROVAL_REQUIRED')
   Object.assign(result,{catalogReviewed:args[5].slice('--catalog-reviewed='.length),runtimeReviewed:args[6].slice('--runtime-reviewed='.length),isolationReviewed:true})
  }
  return result
 }
 throw Error('INVOCATION_REJECTED')
}
