// Repair only the stopped matching-readiness procedure. No CLI/network/database,
// credential access, nonce generation, deployment or application activation.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {join,resolve,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const hash=b=>createHash('sha256').update(b).digest('hex')
export const reviewedMatchingManifest='37efc0a244d239eff61f1fe5527476a25ef641287d89cff393e63ae4f80f6238'
const source='.local/beta-readiness/matching-readiness-reviewed-20261110'
const session='/home/developer/.beyuno-credentials/matching-edge-readiness-current-20261110.json'
export async function prepareCurrentMatchingReadiness(output){
 const root=resolve(output),original=await readFile(join(source,'manifest.json'))
 if(hash(original)!==reviewedMatchingManifest)throw Error('MATCHING_PARENT_MANIFEST_CHANGED')
 const old=JSON.parse(original),files=new Map()
 for(const [p,pin]of Object.entries(old.files)){
  if(!/^(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/.test(p)||p.split('/').includes('..'))throw Error('MATCHING_PARENT_PATH_REJECTED')
  const bytes=await readFile(join(source,p));if(hash(bytes)!==pin)throw Error('MATCHING_PARENT_ARTIFACT_CHANGED')
  files.set(p,bytes)
 }
 try{await lstat(root);throw Error('MATCHING_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const operations=JSON.parse(files.get('operations.json'))
 delete operations.existingVersion;delete operations.readinessVersion;delete operations.restoreVersion
 operations.versionPolicy='fresh_same_source_snapshot_then_exact_next_version'
 operations.afterSecretEntry='refresh_snapshot_after_dashboard_changes_settle'
 operations.restorePolicy='refresh_readiness_identity_then_exact_next_version_restore_original_bytes'
 operations.sessionFile=session
 operations.secretInventory={command:['secrets','list','--remote=exampleprojectrefabc','--output','json'],supportedCliHelpRequired:true,output:'names_only_never_values_or_digests',onFailure:'stop_no_retry'}
 files.set('operations.json',JSON.stringify(operations,null,2)+'\n')
 const probe=files.get('owner-probe.mjs').toString()
 const oldSession='/home/developer/.beyuno-credentials/matching-edge-readiness.json'
 if(probe.split(oldSession).length!==2)throw Error('MATCHING_SESSION_PATH_CHANGED')
 files.set('owner-probe.mjs',probe.replace(oldSession,session))
 files.set('accepted-disabled-functions.json',await readFile('deployment/supabase-edge/accepted-disabled-functions.json'))
 const state=await readFile('scripts/supabase-edge/deployment-state.mjs','utf8')
 files.set('deployment-state.mjs',state.replace('../../deployment/supabase-edge/accepted-disabled-functions.json','./accepted-disabled-functions.json'))
 files.set('verify-current.mjs',`// Metadata file only: no provider access, credentials, SQL or deployment.\nimport {readFile} from 'node:fs/promises';\nimport {verify} from './owner-probe.mjs';\nimport {matchingDeploymentPlan} from './deployment-state.mjs';\ntry{const [mode,pin,path,...extra]=process.argv.slice(2);if(mode!=='--verify-disabled-metadata'||extra.length||!path)throw Error();await verify(pin);const snapshot=JSON.parse(await readFile(path,'utf8'));console.log(JSON.stringify(matchingDeploymentPlan(snapshot)))}catch{console.log(JSON.stringify({code:'MATCHING_FRESH_METADATA_REJECTED',hosted_mutations:'not_dispatched',retry:false}));process.exitCode=1}\n`)
 files.set('README.md',`# Current matching-only read-only acceptance; no execution authorized\n\n`+
 `This supersedes only the stale version1/2/3 and local nonce path assumptions in the old reviewed matching bundle. Parent manifest ${reviewedMatchingManifest}. Both deployment request files and ALL six deployed dependency/source files are copied byte-for-byte. All fifteen identity/TLS/privilege assertions, exact ledger56, SCRAM, CA/SNI, restricted role, read-only transaction, ROLLBACK, independent Cloud/Auth preflight and cleanup obligations are unchanged. No new business feature, secret scope or publication authority.\n\n`+
 `1. Owner authenticates the existing Supabase CLI using its normal login flow (no token/password in arguments or chat). Inspect current --help before a name-only inventory: the installed CLI uses --remote, not --project-ref. Capture output privately and return names/presence only. STOP if access/schema/identity is uncertain. Do not repeat automatically.\n`+
 `2. Separately authorize the existing matching-only project-wide secret boundary and one bounded session. Require the unchanged approved Cloud/Auth preflight, project Free/healthy, ledger56, exact four LOGIN memberships, preservation counts and disabled safeguards. Verify the seven names absent before entry; any collision requires reconciliation, never overwrite. No administrator/Storage/other worker credentials. Then generate local controls once: node ABSOLUTE_CANDIDATE/owner-controls.mjs --owner-approved-local-controls MANIFEST_SHA256. NEW path ${session}, 0600 in0700 owner directory; refuses overwrite, expires after20minutes, never renews automatically. The old nonce/attempt/evidence files stay untouched. Enter only the seven reviewed keys through owner Dashboard and verify their names/applied state. Never expose password/nonce or put them in Netlify/Git/logs. This builder does not generate controls.\n`+
 `3. Before replacement, use fresh supported list_edge_functions metadata (project, observedAt epoch milliseconds, functions array). Save ONLY public metadata to an owner-private JSON. Run node ABSOLUTE_CANDIDATE/verify-current.mjs --verify-disabled-metadata MANIFEST_SHA256 METADATA_JSON. It requires all ten exact IDs/code hashes/JWT contracts and ACTIVE state, age at most60seconds. A higher version alone is accepted only for identical code. Take this snapshot AFTER the seven secret entries in step2 have settled; do not use the planning observation from bundle preparation. Expect exactly fresh matching version+1 for the ONE deployment. STOP on a concurrent/unknown change.\n`+
 `4. Use unchanged requests/deploy-matching-readiness.json once. Verify same function ID, ACTIVE, expected next version and exact deployed file contents against the approved payload. All peers retain original IDs/code/JWT contracts. Dashboard secret updates can refresh version counters; do not treat them as code changes or silently ignore a code mismatch. Business dispatch remains compiled-disabled regardless of flags.\n`+
 `5. Perform the previously reviewed metadata health, denied unauthenticated readiness and compiled-disabled root checks, then exactly ONE authorized POST using node ABSOLUTE_CANDIDATE/owner-probe.mjs --owner-approved-one-probe MANIFEST_SHA256. Require EDGE_CONNECTION_READONLY_VERIFIED, exact matching LOGIN/capability and business_dispatch:not_reached. The exclusive attempt receipt precedes the request and cannot be deleted to permit retry.\n`+
 `6. On success, freshly verify readiness source/ID/ACTIVE state and derive the restoration version from its current version+1, not an old fixed3. Restore unchanged requests/restore-matching-disabled.json once, confirm disabled/readiness-disabled source and response, then owner removes ONLY the seven keys introduced by this session. Removal may refresh version counters again; recheck exact disabled ID/source/JWT. Require independent read-only preservation checks. Never remove keys before verified restoration or infer absence from a code/version.\n\n`+
 `STOP immediately on error, timeout, unknown result or scope mismatch. No automatic retry, credential changes, SQL grants, migration, schedule, Netlify mutation or activation. On failed readiness, preserve evidence; restoration/cleanup require the already explicit approved scope and a confirmed state, not speculative repairs. Do not dispatch an authenticated probe until separately authorized. Original runner tests and Deno15-assertion tests remain included and use synthetic values only.\n`)
 const inputs={}
 for(const p of ['scripts/supabase-edge/prepare-matching-readiness.mjs','scripts/supabase-edge/deployment-state.mjs','deployment/supabase-edge/accepted-disabled-functions.json'])inputs[p]=hash(await readFile(p))
 files.set('source-inputs.json',JSON.stringify(inputs,null,2)+'\n')
 const pins={};await mkdir(root,{recursive:true,mode:0o700})
 for(const [p,bytes]of files){await mkdir(dirname(join(root,p)),{recursive:true,mode:0o700});await writeFile(join(root,p),bytes,{mode:0o600,flag:'wx'});pins[p]=hash(bytes)}
 const manifest=JSON.stringify({...old,kind:'beyuno-matching-hosted-readonly-current-v2',parentManifest:reviewedMatchingManifest,files:pins},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{mode:0o600,flag:'wx'})
 return {root,manifestSha256:hash(manifest),credentialsIncluded:false,hostedOperations:'not_executed',businessDispatch:'compiled_disabled'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.length!==3)throw Error('MATCHING_PRIVATE_OUTPUT_REQUIRED')
 prepareCurrentMatchingReadiness(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(()=>{console.error('MATCHING_LOCAL_PREPARATION_UNCONFIRMED');process.exitCode=1})
}
