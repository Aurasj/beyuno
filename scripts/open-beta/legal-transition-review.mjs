// Preparation only. Generates no mutation SQL and never contacts a provider.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {approvedBackendLedgers} from '../serverless/ledger.mjs'
import {exactLedgerGuardSql} from '../prepare-beta-deployment.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
const legalRoot='docs/legal-drafts/open-beta-20261112'
const legalManifest='fa4964531b225db4f0aba0d2f3c804020eda1a67aac7bff9d799bcab94625da4'
export async function prepareLegalTransitionReview(output){
 const root=resolve(output)
 if(!root.startsWith(resolve('.local/beta-readiness')+'/'))throw Error('LEGAL_PRIVATE_OUTPUT_REQUIRED')
 try{await lstat(root);throw Error('LEGAL_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const bytes=await readFile(legalRoot+'/review-manifest.json'),review=JSON.parse(bytes)
 if(sha(bytes)!==legalManifest||review.approved!==false||review.installable!==false)throw Error('LEGAL_REVIEW_DRIFT')
 for(const d of Object.values(review.documents))if(sha(await readFile(legalRoot+'/'+d.path))!==d.sha256)throw Error('LEGAL_DOCUMENT_DRIFT')
 const ledger=approvedBackendLedgers().find(prefix=>prefix.length===64)
 if(ledger.length!==64)throw Error('LEGAL_EXACT64_REQUIRED')
 const oldPair=[['00000000-0000-4000-8000-000000000020','terms','beyuno-terms-en-beta-v3'],['00000000-0000-4000-8000-000000000021','privacy','beyuno-privacy-en-beta-v5']]
 const plan={project:'exampleprojectrefabc',approved:false,installable:false,requiredLedger:64,legalReviewManifest:legalManifest,
  baselineEvidence:'Prior installation receipt only; exact current pair must be freshly verified before authorization.',
  expectedOldPair:oldPair,proposedDocuments:review.documents,
  transaction:['Require owner approval of all four exact document hashes and resolved launch decisions.','Run migration64 independent verifier, Auth closure check and activity/lock check.','Lock legal metadata against concurrent changes; capture old rows and acceptance-reference fingerprint.','Append only two new English version rows; do not update old versions or text.','Deactivate old pair and activate new pair atomically; retain all prior IDs, timestamps and references.','Require exactly four metadata rows, two active with exactly one per type; acceptance history and ledger unchanged.','Commit only with all application gates still closed.'],
  translations:'Publish Romanian translations with the approved frontend legal release artifact; no extra database metadata rows.',
  rollback:'On uncertainty stop and reconcile read-only. Do not delete history or rerun. Before admission an independently authorized transaction may restore the old active pair; keep new rows inactive.',
  notIncluded:['Mutation SQL','Approval evidence','Public registration release JSON','Activation','Owner approval','Fresh Cloud verification']}
 const oldValues=oldPair.map(([id,type,version])=>`('${id}'::uuid,'${type}','${version}')`).join(',')
 const sql=`begin read only;\nset local statement_timeout='10s';\n${exactLedgerGuardSql(ledger)}\ndo $legal$ begin\n if session_user<>'postgres' or current_setting('role')<>'none' or auth.uid() is not null then raise exception 'OPENLEGAL_ROLE';end if;\n if (select count(*) from public.legal_documents)<>2 or exists(select 1 from (values ${oldValues}) expected(id,kind,version) left join public.legal_documents actual on actual.id=expected.id and actual.document_type=expected.kind and actual.version=expected.version and actual.is_active where actual.id is null) then raise exception 'OPENLEGAL_BASELINE';end if;\n if exists(select 1 from public.legal_acceptances) then raise exception 'OPENLEGAL_ACCEPTANCE_BASELINE';end if;\n if (select count(*) from private.public_registration_policy)<>1 or exists(select 1 from private.public_registration_policy where enabled or google_enabled) then raise exception 'OPENLEGAL_REGISTRATION_NOT_CLOSED';end if;\nend $legal$;\nselect 'OPENLEGAL_BASELINE_READONLY_VERIFIED' as code,64 as ledger;\nrollback;\n`
 await mkdir(root,{mode:0o700,recursive:true})
 const artifacts={'transition-review.json':JSON.stringify(plan,null,2)+'\n','01-legal-baseline-readonly.sql':sql}
 for(const [p,b]of Object.entries(artifacts))await writeFile(join(root,p),b,{mode:0o600,flag:'wx'})
 const manifest=JSON.stringify({approved:false,installable:false,project:plan.project,requiresLedger:64,legalReviewManifest:legalManifest,sourceHashes:{'scripts/open-beta/legal-transition-review.mjs':sha(await readFile('scripts/open-beta/legal-transition-review.mjs'))},hashes:Object.fromEntries(Object.entries(artifacts).map(([p,b])=>[p,sha(b)]))},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{mode:0o600,flag:'wx'})
 return {root,manifestSha256:sha(manifest),approved:false,installable:false,mutationSqlGenerated:false,cloud:'not_reached'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(process.argv.length!==3)throw Error('LEGAL_OUTPUT_REQUIRED')
 prepareLegalTransitionReview(process.argv[2]).then(x=>console.log(JSON.stringify(x))).catch(()=>{console.error('LEGAL_TRANSITION_REVIEW_UNCONFIRMED');process.exitCode=1})
}
