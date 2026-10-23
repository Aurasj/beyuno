// Complete local import/resource closure, plus explicit security inputs. External packages bind to the lockfile.
import assert from 'node:assert/strict'
import {readFileSync,lstatSync,realpathSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {posix} from 'node:path'
import ts from 'typescript'
import {ROOT} from '../linux-fresh/policy.mjs'
import {hash} from './manifest.mjs'
export const reviewPaths=Object.freeze([
 'scripts/linux-acceptance/review.mjs','scripts/linux-acceptance/auth-diagnostics.mjs','scripts/linux-acceptance/runtime-readiness.mjs','scripts/linux-acceptance/auth-runtime-inspection.mjs',
 'scripts/local-docker.mjs','scripts/local-credentials.mjs','scripts/linux-fresh/diagnostics.mjs','src/main.tsx','index.html','supabase/config.toml','supabase/seed.sql','scripts/linux-fresh/volume-metadata.c','scripts/linux-fresh/volume-metadata.sudoers.example',
 'scripts/linux-acceptance.mjs','scripts/linux-acceptance/manifest.mjs','scripts/linux-acceptance/observation.mjs',
 'scripts/linux-acceptance/state.mjs','scripts/linux-acceptance/scope.mjs','scripts/linux-acceptance/browser.mjs','scripts/linux-acceptance/runner.mjs','scripts/linux-acceptance/live.mjs','scripts/linux-acceptance/recovery.mjs',
 'scripts/linux-acceptance/auth-requests.mjs','scripts/linux-acceptance/auth-mail.mjs','scripts/linux-acceptance/auth-driver.mjs','scripts/linux-acceptance/auth-observer.mjs','scripts/linux-acceptance/auth-cleanup.mjs',
 'scripts/linux-acceptance/auth-runtime.mjs','scripts/linux-acceptance/auth-evidence.mjs',
 'scripts/linux-acceptance/auth-snapshot.mjs','scripts/linux-acceptance/auth-artifacts.mjs','scripts/linux-acceptance/auth-mailpit.mjs','scripts/linux-acceptance/auth-quiescence.mjs','scripts/linux-acceptance/auth-live-observer.mjs','scripts/linux-acceptance/auth-adapter.mjs',
 'tests/linux-e2e/auth.e2e.mjs','src/auth/auth-destination.ts','src/auth/auth-store.ts','src/auth/recovery.ts','src/pages/LoginPage.tsx','src/pages/AuthCallbackPage.tsx','src/pages/ForgotPasswordPage.tsx','src/pages/ResetPasswordPage.tsx',
 'scripts/linux-fresh.mjs','scripts/linux-fresh/startup.mjs','scripts/linux-fresh/policy.mjs','scripts/linux-fresh/provenance.mjs','scripts/linux-fresh/project.mjs','scripts/linux-fresh/state.mjs','scripts/linux-fresh/runtime-compatibility.mjs','scripts/linux-fresh/inputs.json','scripts/linux-fresh/migrations.json',
 'scripts/linux-fresh/checks.mjs','scripts/linux-fresh/process.mjs','src/lib/supabase.ts','src/onboarding/profile-service.ts','src/onboarding/profile.ts','src/auth/ProtectedRoute.tsx','src/components/LogoutButton.tsx',
 'scripts/private-photo/targets.mjs','scripts/private-photo/linux-runtime.mjs','scripts/private-photo/service.mjs','scripts/private-photo/database.mjs','scripts/private-photo/storage.mjs',
 'src/lib/signup.ts','src/pages/SignupPage.tsx','vite.config.ts','package.json','package-lock.json',
])

const sourceFile=/\.(?:[cm]?[jt]s|jsx|tsx)$/
export function reviewInventory({read=path=>readFileSync(ROOT+'/'+path),roots=reviewPaths}={}){
 const seen=new Set(),pending=[...roots]
 const pins=JSON.parse(read('scripts/linux-fresh/migrations.json').toString())
 for(const name of Object.keys(pins)){assert.match(name,/^\d{14}_[a-z0-9_]+\.sql$/);pending.push('supabase/migrations/'+name)}
 function resolve(spec,importer){
  assert.ok(!spec.includes('\\')&&!spec.includes('?')&&!spec.includes('#'),'REVIEW_IMPORT_REJECTED')
  const path=posix.normalize(posix.join(posix.dirname(importer),spec))
  assert.ok(!path.startsWith('../')&&!posix.isAbsolute(path)&&!path.split('/').some(p=>p.startsWith('.')),'REVIEW_PATH_REJECTED')
  const candidates=posix.extname(path)?[path]:[path,...['.ts','.tsx','.mjs','.js','.jsx','.json','/index.ts','/index.tsx','/index.mjs','/index.js'].map(s=>path+s)]
  for(const p of candidates){try{const s=lstatSync(ROOT+'/'+p);if(s.isDirectory())continue;assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'REVIEW_REGULAR_FILE_REQUIRED');assert.equal(realpathSync(ROOT+'/'+p),ROOT+'/'+p,'REVIEW_CANONICAL_FILE_REQUIRED');return p}catch(e){if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e}}
  throw Error('REVIEW_DEPENDENCY_MISSING')
 }
 while(pending.length){
  const path=pending.pop();if(seen.has(path))continue
  assert.ok(!path.startsWith('/')&&!path.split('/').some(p=>p==='..'||p.startsWith('.')),'REVIEW_PATH_REJECTED')
  const full=ROOT+'/'+path,s=lstatSync(full);assert.ok(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'REVIEW_REGULAR_FILE_REQUIRED');assert.equal(realpathSync(full),full,'REVIEW_CANONICAL_FILE_REQUIRED')
  const bytes=read(path);seen.add(path);if(!sourceFile.test(path))continue
  const file=ts.createSourceFile(path,bytes.toString(),ts.ScriptTarget.Latest,true)
  assert.equal(file.parseDiagnostics.length,0,'REVIEW_SOURCE_PARSE_REJECTED')
  const add=value=>{if(value.startsWith('.'))pending.push(resolve(value,path));else assert.ok(!value.startsWith('/')&&!value.startsWith('file:')&&!value.includes('://'),'REVIEW_EXTERNAL_IMPORT_REJECTED')}
  function visit(node){
   if(ts.isImportDeclaration(node)||ts.isExportDeclaration(node)){if(node.moduleSpecifier){assert.ok(ts.isStringLiteralLike(node.moduleSpecifier),'REVIEW_IMPORT_REJECTED');add(node.moduleSpecifier.text)}}
   if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword){assert.ok(node.arguments.length>=1&&ts.isStringLiteralLike(node.arguments[0]),'DYNAMIC_REVIEW_IMPORT_REJECTED');add(node.arguments[0].text)}
   if(ts.isImportEqualsDeclaration(node)&&ts.isExternalModuleReference(node.moduleReference)){assert.ok(node.moduleReference.expression&&ts.isStringLiteralLike(node.moduleReference.expression),'REVIEW_IMPORT_REJECTED');add(node.moduleReference.expression.text)}
   if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='require'){assert.ok(node.arguments.length===1&&ts.isStringLiteralLike(node.arguments[0]),'DYNAMIC_REVIEW_IMPORT_REJECTED');add(node.arguments[0].text)}
   if(ts.isNewExpression(node)&&node.expression.getText(file)==='URL'&&node.arguments?.length===2&&ts.isStringLiteralLike(node.arguments[0])&&node.arguments[1].getText(file)==='import.meta.url'&&!node.arguments[0].text.endsWith('/'))add(node.arguments[0].text)
   ts.forEachChild(node,visit)
  }
  visit(file)
 }
 return Object.freeze([...seen].sort())
}
export function reviewDigest({read=path=>readFileSync(ROOT+'/'+path)}={}){
 const paths=reviewInventory({read})
 return hash(paths.map(path=>[path,createHash('sha256').update(read(path)).digest('hex')]))
}
