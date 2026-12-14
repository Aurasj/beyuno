// Assemble verified LOCAL release inputs only. No provider, SQL or credentials.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
const sha=b=>createHash('sha256').update(b).digest('hex')
const inputs=[
 ['backend','.local/beta-readiness/open-beta64-backend-coordinated-20261115','manifest.json','fe65dfb4a061fde272d3b0c1368bf2bdf9aa83bc15c3ebe0fa9bcb825abdb5a1'],
 ['frontend','.local/beta-readiness/open-beta64-production-frontend-20261115','manifest.json','962b58037273f100b3b165924325dfd8feefd486d5d3853b217d121465f5c289'],
 ['migration64','.local/beta-readiness/open-beta64-final-candidate-20261113','manifest.json','2f7d1f95a94c9766977600f68ad2d5eaa607489d991cca0e9be1eaca2e5b1195'],
 ['service-logins63','.local/beta-readiness/service-logins63-local-qualified-20261113','manifest.json','0f584482e18fdd4341635f39a0ef4468a30eec24ae9e42aab06cdf9a7e62623c'],
 ['service-logins64','.local/beta-readiness/service-logins64-local-candidate-20261115','manifest.json','52d943d8f754c6549c05710622a99259ef95c60d16279a2b765fb4ffe55c16c0'],
 ['legal-transition-review','.local/beta-readiness/open-beta64-legal-transition-review-20261115','manifest.json','48af71ee27497b5a51035f10e522cb0a79fa98e01d85a4db1b7f47b98a6c7630'],
 ['accepted63-local','.local/beta-readiness/matching-capability63-local-qualified-20261115','manifest.json','8fb7f54d8124aa65f43e9e8da734e2baaf8d7e593a7eda92c2df6f66bf143fb5'],
 ['legal-review','docs/legal-drafts/open-beta-20261112','review-manifest.json','7c24b4824f8fbdba12a64340ac2091c9a46f534a6167948e5b51e75293b1beb9'],
]
export async function prepareCoordinatedRelease(output){
 const root=resolve(output)
 if(!root.startsWith(resolve('.local/beta-readiness')+'/'))throw Error('COORDINATED_PRIVATE_OUTPUT_REQUIRED')
 try{await lstat(root);throw Error('COORDINATED_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 await mkdir(root,{recursive:true,mode:0o700})
 const hashes={},sourceHashes={},nested={}
 const put=async(p,b)=>{
  if(p.split('/').includes('..')||p.startsWith('/')||/(?:^|\/)(?:\.env[^/]*|[^/]*\.PRIVATE(?:\.[^/]*)?|operator\.json|[^/]*passwords[^/]*|[^/]*credentials[^/]*\.json)$/i.test(p))throw Error('COORDINATED_PRIVATE_INPUT_REJECTED')
  await mkdir(dirname(join(root,p)),{recursive:true,mode:0o700});await writeFile(join(root,p),b,{flag:'wx',mode:0o600});hashes[p]=sha(b)
 }
 for(const [label,dir,manifestName,pin]of inputs){
  const bytes=await readFile(join(dir,manifestName));if(sha(bytes)!==pin)throw Error('COORDINATED_MANIFEST_DRIFT')
  const m=JSON.parse(bytes);nested[label]=pin
  for(const [p,h]of Object.entries(m.sourceHashes??{})){if(sha(await readFile(p))!==h)throw Error('COORDINATED_SOURCE_DRIFT');if(sourceHashes[p]&&sourceHashes[p]!==h)throw Error('COORDINATED_SOURCE_CONFLICT');sourceHashes[p]=h}
  let files={...m.hashes}
  if(label==='legal-review'){
   if(m.approved!==false||m.installable!==false)throw Error('COORDINATED_UNAPPROVED_LEGAL_REQUIRED')
   files={...m.review_artifacts,...Object.fromEntries(Object.values(m.documents).map(d=>[d.path,d.sha256]))}
  }
  for(const [p,h]of Object.entries(files)){const b=await readFile(join(dir,p));if(sha(b)!==h)throw Error('COORDINATED_ARTIFACT_DRIFT');await put(label+'/'+p,b)}
  await put(label+'/'+manifestName,bytes)
 }
 const evidence=[
  ['native64/results.json','.local/beta-readiness/open-beta64-native-qualified-v6-20261115/results.json'],
  ['native64/qualify.mjs','.local/beta-readiness/open-beta64-native-qualification-20261115/qualify.mjs'],
  ['native64/client.mjs','.local/beta-readiness/open-beta64-native-qualified-v6-20261115/native-client64.mjs'],
  ['packaged-disabled/results.json','.local/beta-readiness/open-beta64-packaged-runtime-v2-20261115/results.json'],
  ['packaged-readiness/results.json','.local/beta-readiness/open-beta64-readiness-runtime-20261115/results.json'],
  ['focused-tests.tap','.local/beta-readiness/open-beta64-release-evidence-20261115/focused-tests.tap'],
 ]
 for(const [name,path]of evidence)await put('evidence/'+name,await readFile(path))
 const native=JSON.parse(await readFile(evidence[0][1]))
 if(native.status!=='PASSED'||native.installedLedger!==64||native.readiness.length!==12||native.readiness.some(x=>x.value.code!=='EDGE_CONNECTION_READONLY_VERIFIED'||Object.keys(x.all15).length!==15||!Object.values(x.all15).every(v=>v===true)))throw Error('COORDINATED_NATIVE_QUALIFICATION_REQUIRED')
 const tap=await readFile(evidence.at(-1)[1],'utf8')
 if(!/^ℹ fail 0$/m.test(tap)||!/^ℹ tests 80$/m.test(tap))throw Error('COORDINATED_FOCUSED_TESTS_REQUIRED')
 const hostedRoot='.local/beta-readiness/matching-capability63-hosted-acceptance-20261115',hostedManifest=await readFile(hostedRoot+'/execution-evidence-manifest.json')
 if(sha(hostedManifest)!=='4fd55736d445214f514733e5e66d26c81ece3bcb428f65463e28cb364027f2e1')throw Error('COORDINATED_HOSTED63_RECEIPT_PIN')
 const hm=JSON.parse(hostedManifest),receipt=await readFile(hostedRoot+'/acceptance-result.json')
 if(sha(receipt)!==hm.files['acceptance-result.json'])throw Error('COORDINATED_HOSTED63_RECEIPT_DRIFT')
 const result=JSON.parse(receipt)
 if(result.http!==200||result.responseCode!=='EDGE_CONNECTION_READONLY_VERIFIED'||result.authenticatedAttempts!==1)throw Error('COORDINATED_HOSTED63_NOT_ACCEPTED')
 await put('evidence/hosted63/acceptance-result.json',receipt);await put('evidence/hosted63/execution-evidence-manifest.json',hostedManifest)
 for(const p of ['docs/beyuno-open-beta64-coordinated-release.md','docs/beyuno-open-beta-oauth-release.md','scripts/open-beta/coordinated-release.mjs','scripts/open-beta/build-production-frontend.mjs','scripts/open-beta/release-frontend.mjs','scripts/open-beta/legal-transition-review.mjs','scripts/open-beta/service-logins64.mjs','tests/open-beta-release-preparation.test.mjs','tests/beta-deployment-artifact.test.mjs','tests/open-beta-oauth-browser.test.mjs','tests/registration-browser.test.mjs'])sourceHashes[p]=sha(await readFile(p))
 for(const [p,h]of Object.entries(sourceHashes)){const b=await readFile(p);if(sha(b)!==h)throw Error('COORDINATED_CONCURRENT_SOURCE_DRIFT');await put('source-snapshots/'+p,b)}
 await put('README.md',await readFile('docs/beyuno-open-beta64-coordinated-release.md'))
 const manifest=JSON.stringify({schemaVersion:1,project:'exampleprojectrefabc',site:'00000000-0000-4000-8000-000000000017',approved:false,installable:false,status:'LOCAL_QUALIFIED_CLOSED_RELEASE_CANDIDATE',requiresHostedBaseline:63,installsLedger:64,businessDispatch:'compiled_disabled',registration:'closed',secretsIncluded:false,physicalErasureVerified:false,legalApproval:false,nestedManifests:nested,qualification:{focusedTestsPassed:80,legalIntegrityChecks:50,nativeDatabase:'PostgreSQL17.11 disposable exact58–64',nodeDenoReadinessPasses:12,packagedDisabledEdgeFunctions:8,packagedReadinessFunctions:6,netlifyComputeFunctions:2,hosted64Accepted:false},serviceProvisioning:'Agent1 separately owns exact63 provisioning/credential acceptance; wait for session closure. Never recreate roles already installed; exact64 alternative only if63 was deferred.',hostedDependencies:['Fresh closed-source/ledger/role/preservation checks after Agent1 closes63 workflow','Owner-approved safe restricted credential provisioning; no logged passwords/verifiers','Exact four-document owner approval and unresolved Article9/10, provider-account and retention decisions','Separately approved legal metadata transition and public legal release artifact','Owner Google Web client and Supabase provider configuration','Restricted secrets, disabled64 deployment and bounded hosted64 acceptance','Real email, two-user features, photo/deletion and device acceptance before public admission'],sourceHashes,hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{flag:'wx',mode:0o600})
 return{root,manifestSha256:sha(manifest),files:Object.keys(hashes).length,hostedOperations:'none',approved:false,installable:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(process.argv.length!==3)throw Error('COORDINATED_OUTPUT_REQUIRED')
 prepareCoordinatedRelease(process.argv[2]).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error('COORDINATED_RELEASE_STOP',/^[A-Z0-9_]+$/.test(e.message)?e.message:'LOCAL_UNCONFIRMED');process.exitCode=1})
}
