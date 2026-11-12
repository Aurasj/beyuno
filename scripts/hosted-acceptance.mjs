// One local-only acceptance inventory/report checker. No HTTP, SQL, provider,
// browser login, fixture creation or activation code is reachable from this CLI.
import {readFile,lstat} from 'node:fs/promises'
import {dirname,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
export const acceptanceStages=Object.freeze([
 ['auth','Two new owner-approved disposable accounts: real confirmation, recovery, expired/replayed links and safe returns.'],
 ['onboarding','Both users complete three steps, preferences and separate affirmative disclosure; reload/resume.'],
 ['matching','Natural-time eligible round through the real solver/release; no force-pair, clock change or public admission.'],
 ['chat','Two isolated sessions: ordered sends, cursor pagination, reconnect, lost-final-hint reconciliation and account switching.'],
 ['discover','Persist qualifying messages: Levels 1–4 at totals 5/10/15/20 and each participant 2/4/6/8.'],
 ['photos','Generated images only; exact 5 MB two-chunk upload, interrupted upload, mutual approval, withdrawal and immediate preview revocation.'],
 ['decisions','Private revision-bound mutual Keep; exact retry and Discover close during pending work.'],
 ['expiry','Wait for actual next-day 20:00 Bucharest expiry; explicitly authorize existing finalization; no early expiry.'],
 ['connection','Both see the authorized permanent Connection, messages/Discover; no inherited photo permission or daily decisions.'],
 ['safety','End Connection first, then separate Report/Block via the historical authorized Safety route; no restored chat access.'],
 ['moderation','Separately approved moderator reviews the disposable report; restricted user sees notice and appeal; generic email once.'],
 ['push','Two subscribed devices, foreground exact-conversation suppression, 5-minute grouping, logout/revocation and generic click navigation.'],
 ['reminder','Real Bucharest 18:00–18:30 active-temporary reminder, expiry bound; observe before the expiry stage ends the daily conversation.'],
 ['privacy','Export, immediate revocation and staged deletion; photo erasure must satisfy independently approved evidence; retain receipts.'],
 ['android','Real Android: HTTPS/PWA, optional install, permission denial, keyboard, safe areas, background and reconnect.'],
 ['iphone','Real supported iPhone: Safari plus Home Screen PWA, explicit permission, background push and keyboard/safe areas.'],
])
export function hostedAcceptancePlan(){
 return {project:'exampleprojectrefabc',origin:'https://beyuno.example.invalid',aliases:['A','B'],execution:'not_authorized',
  runbook:'docs/beyuno-hosted-e2e.md',stages:acceptanceStages.map(([id,action])=>({id,action,status:'not_run'})),
  requiredApprovals:['secret-isolation','disabled-preview','smtp-and-sender','restricted-push-migration-and-logins','beta-admission-and-schedules','managed-erasure-evidence','two-disposable-accounts-and-preservation','hosted-acceptance','final-activation']}
}
export function verifyHostedEvidence(report){
 const fail=()=>{throw Error('HOSTED_ACCEPTANCE_EVIDENCE_REJECTED')}
 if(!report||report.project!=='exampleprojectrefabc'||report.origin!=='https://beyuno.example.invalid'
  ||JSON.stringify(report.aliases)!=='["A","B"]'||report.source!=='real-hosted-services'
  ||!Array.isArray(report.results)||report.results.length!==acceptanceStages.length)fail()
 const ids=acceptanceStages.map(([id])=>id),seen=new Set()
 for(const row of report.results){
  if(!row||Object.keys(row).sort().join(',')!=='evidence,id,status'||!ids.includes(row.id)||seen.has(row.id)
   ||!['passed','failed','blocked','not_run'].includes(row.status)||!Array.isArray(row.evidence)||row.evidence.length>8
   ||row.evidence.some(value=>typeof value!=='string'||!/^[a-z0-9][a-z0-9_-]{0,63}\.(?:json|png|txt)$/.test(value))
   ||row.status==='passed'&&row.evidence.length===0)fail()
  seen.add(row.id)
 }
 const complete=report.results.every(row=>row.status==='passed')
 return {code:complete?'HOSTED_OBSERVATIONS_RECORDED':'HOSTED_ACCEPTANCE_INCOMPLETE',
  passed:report.results.filter(r=>r.status==='passed').length,total:ids.length,
  remaining:report.results.filter(r=>r.status!=='passed').map(r=>r.id),
  activation:'requires_separate_owner_approval',evidence:'owner_recorded_not_independently_authenticated'}
}
async function main(args){
 if(args.length===1&&args[0]==='plan')return hostedAcceptancePlan()
 if(args.length!==2||args[0]!=='verify-evidence')throw Error('HOSTED_ACCEPTANCE_PLAN_OR_PRIVATE_EVIDENCE_REQUIRED')
 const file=resolve(args[1]),parent=await lstat(dirname(file)),stat=await lstat(file)
 if(!parent.isDirectory()||parent.isSymbolicLink()||parent.uid!==process.getuid()||(parent.mode&0o777)!==0o700
  ||!stat.isFile()||stat.isSymbolicLink()||stat.uid!==process.getuid()||(stat.mode&0o777)!==0o600||stat.size>65536)throw Error('HOSTED_ACCEPTANCE_PRIVATE_EVIDENCE_REQUIRED')
 return verifyHostedEvidence(JSON.parse(await readFile(file,'utf8')))
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r,null,2))).catch(()=>{console.error('HOSTED_ACCEPTANCE_LOCAL_CHECK_FAILED');process.exitCode=1})
}
