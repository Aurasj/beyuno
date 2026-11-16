// Separate forward-compatible installer candidate; never edits/relabels frozen63.
import {readFile,writeFile,mkdir,lstat} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {serviceLoginSql,serviceLogins} from '../schema-installation/service-logins.mjs'
import {privacyRpcSignatures} from '../account-privacy/cloud.mjs'
import {approvedBackendLedgers} from '../serverless/ledger.mjs'
import {exactLedgerGuardSql} from '../prepare-beta-deployment.mjs'
const sha=b=>createHash('sha256').update(b).digest('hex')
export function serviceLogin64Sql(){
 if(JSON.stringify(privacyRpcSignatures(63))!==JSON.stringify(privacyRpcSignatures(64)))throw Error('SLOGIN64_PRIVACY_CONTRACT_CHANGED')
 const ledger=approvedBackendLedgers().find(prefix=>prefix.length===64)
 if(ledger.length!==64)throw Error('SLOGIN64_EXACT_PREFIX_REQUIRED')
 const guard=exactLedgerGuardSql(ledger).replace(/^do \$prefix\$ begin /,'').replace(/end \$prefix\$;\n$/,'')
 const original=serviceLoginSql(),out={}
 for(const [kind,sql]of Object.entries(original)){
  const lines=sql.split('\n'),matches=lines.filter(l=>l.includes("raise exception 'SLOGIN63_LEDGER'"))
  if(matches.length!==1)throw Error('SLOGIN64_REVIEWED_BOUNDARY_DRIFT')
  const fingerprint="if (select encode(sha256(convert_to(jsonb_agg(to_jsonb(m) order by version)::text,'UTF8')),'hex') from supabase_migrations.schema_migrations m where version<>'20261112223115')<>'f86db9b45fd464514ab2e17256954cdc122908d5d7d52fe8fc1cd38d12b398a7' then raise exception 'SLOGIN64_HISTORY';end if;"
  const closed="if (select count(*) from private.public_registration_policy)<>1 or exists(select 1 from private.public_registration_policy where enabled or google_enabled) then raise exception 'SLOGIN64_REGISTRATION_NOT_CLOSED';end if;"
  out[kind]=sql.replace(matches[0],guard+'\n'+fingerprint+'\n'+closed).replaceAll('SLOGIN63_','SLOGIN64_')
 }
 return out
}
export async function prepareServiceLogin64(output){
 const root=resolve(output)
 if(!root.startsWith(resolve('.local/beta-readiness')+'/'))throw Error('SLOGIN64_PRIVATE_OUTPUT_REQUIRED')
 try{await lstat(root);throw Error('SLOGIN64_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const parent='.local/beta-readiness/service-logins63-local-qualified-20261113',bytes=await readFile(parent+'/manifest.json')
 if(sha(bytes)!=='0f584482e18fdd4341635f39a0ef4468a30eec24ae9e42aab06cdf9a7e62623c')throw Error('SLOGIN64_PARENT_PIN')
 const m=JSON.parse(bytes)
 for(const [p,h]of Object.entries(m.sourceHashes))if(sha(await readFile(p))!==h)throw Error('SLOGIN64_PARENT_SOURCE_DRIFT')
 for(const [p,h]of Object.entries(m.hashes))if(sha(await readFile(parent+'/'+p))!==h)throw Error('SLOGIN64_PARENT_ARTIFACT_DRIFT')
 const sql=serviceLogin64Sql(),files={'01-create-service-logins.sql':sql.install,'90-verify-service-logins.sql':sql.verify,'roles.json':JSON.stringify(serviceLogins,null,2)+'\n','README.md':'# Exact64 alternative, not a second provisioning operation\n\nCreates the same three PASSWORD NULL restricted service LOGINs only when absent, at the exact pinned64 prefix and unchanged original63 history. Requires old active legal pair, empty production data and all gates closed. No passwords, secrets, grants beyond the reviewed capability/metadata scope, migration rows or service activation. If the exact63 installer was already committed, DO NOT run this installer; verify existing roles separately. Independent verification may verify the same roles after64 and before the legal transition. Unique SCRAM credential establishment requires separate owner approval; passwordless LOGIN creation alone is not usable backend configuration.\n'}
 await mkdir(root,{recursive:true,mode:0o700});const hashes={}
 for(const [p,b]of Object.entries(files)){await writeFile(join(root,p),b,{flag:'wx',mode:0o600});hashes[p]=sha(b)}
 const sourceHashes={...m.sourceHashes}
 for(const p of ['scripts/open-beta/service-logins64.mjs','scripts/serverless/ledger.mjs','scripts/open-beta/candidate.json'])sourceHashes[p]=sha(await readFile(p))
 const manifest=JSON.stringify({project:'exampleprojectrefabc',expectedLedger:64,approved:false,credentialsIncluded:false,alternativeTo63:true,parentManifestSha256:sha(bytes),sourceHashes,hashes},null,2)+'\n'
 await writeFile(join(root,'manifest.json'),manifest,{flag:'wx',mode:0o600})
 return{root,manifestSha256:sha(manifest),hostedOperations:'none'}
}
