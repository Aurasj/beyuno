import {zipFunctions} from '@netlify/zip-it-and-ship-it'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {readFile} from 'node:fs/promises'
export const proofRoot=fileURLToPath(new URL('../../',import.meta.url))
export async function packageProof(destination){
  const list=await zipFunctions(resolve(proofRoot,'scripts/netlify-proof/functions'),destination,{
    basePath:proofRoot,archiveFormat:'none',
    config:{'*':{nodeBundler:'nft',nodeVersion:'24.x'},'matching-proof':{includedFiles:[
      'package.json','package-lock.json','tests/load-ts.mjs','src/matching/**','scripts/netlify-proof/shared.mjs',
      'src/onboarding/profile.ts','src/preferences/preferences.ts',
      'scripts/matching-worker-core.mjs','scripts/matching-worker-solver.mjs','scripts/matching-oracle.mjs',
      'node_modules/typescript/lib/typescript.js','node_modules/typescript/package.json',
    ]},'photo-proof':{includedFiles:[
      'package.json','package-lock.json','scripts/netlify-proof/shared.mjs',
      'scripts/private-photo/processor.mjs','scripts/private-photo/decoder-child.mjs',
      'scripts/private-photo/normalize.mjs','scripts/private-photo/limits.mjs',
      'node_modules/sharp/**','node_modules/@img/**',
    ]}},
  })
  if(list.length!==2||list.some(f=>f.runtimeAPIVersion!==2||f.bundler!=='nft'))throw Error('proof_packaging_failed')
  // No dotenv, runtime evidence or credentials may be included by file tracing.
  for(const f of list)for(const input of f.inputs??[]){
    if(/(?:^|\/)(?:\.env[^/]*|\.local|dev-scenario[^/]*|dev-wall-time-scenario\.json|runtime-approval\.json)(?:\/|$)/.test(input))throw Error('proof_forbidden_input')
  }
  const version=JSON.parse(await readFile(resolve(proofRoot,'node_modules/@netlify/zip-it-and-ship-it/package.json'),'utf8')).version
  return list.map(f=>({name:f.name,path:f.path,bundler:f.bundler,runtimeAPIVersion:f.runtimeAPIVersion,runtimeVersion:f.runtimeVersion,packager_version:version}))
}
