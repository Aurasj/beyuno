// Hash-bound, owner-authorized schema-only installation record.
// This does not execute SQL or change the immutable release candidate.
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const repo = resolve('.')
export const candidatePath = '.local/beta-readiness/open-beta64-to-66-preference-admission-20261116-v2'
export const candidateManifestSha256 = '3892069d29e8b94b13993f3884935df9b3d3ffc7a58c5df46c45044da739a353'
export const authorizationPath = '.local/beta-readiness/schema64-66-owner-authorization-20261116'

const migrationArtifacts = [
  { version: 64, base: 'schema-candidate-v1/ledger64-predecessor/migration64', source: 'supabase/pending-migrations/20261112223115_public_open_beta_registration.sql' },
  { version: 65, base: 'schema-candidate-v1/migration65', source: 'supabase/pending-migrations/20261116101357_defer_beta_admission_until_onboarding.sql' },
  { version: 66, base: 'schema-candidate-v1/migration66', source: 'supabase/pending-migrations/20261116121022_require_preferences_for_beta_admission.sql' },
]

async function verifyPinnedMap(root, paths, label) {
  const problems = []
  for (const [path, expected] of Object.entries(paths ?? {})) {
    try {
      const bytes = await readFile(join(root, path))
      if (sha(bytes) !== expected) problems.push(`${label}:${path}`)
    } catch {
      problems.push(`${label}:${path}:missing`)
    }
  }
  return problems
}

export async function inspectCandidate(root = candidatePath) {
  const absoluteRoot = resolve(root)
  if (!absoluteRoot.startsWith(resolve('.local/beta-readiness') + '/')) throw new Error('SCHEMA_CANDIDATE_PATH_REJECTED')
  const bytes = await readFile(join(absoluteRoot, 'manifest.json'))
  if (sha(bytes) !== candidateManifestSha256) throw new Error('SCHEMA_CANDIDATE_MANIFEST_PIN')
  const manifest = JSON.parse(bytes)
  if (manifest.project !== 'exampleprojectrefabc' || manifest.requiresLedger !== 63 || manifest.installsLedger !== 66 || JSON.stringify(manifest.dependencyChain) !== JSON.stringify([64, 65, 66])) throw new Error('SCHEMA_CANDIDATE_SCOPE')
  if (manifest.approved !== false || manifest.installable !== false) throw new Error('IMMUTABLE_CANDIDATE_STATE_CHANGED')

  let problems = await verifyPinnedMap(absoluteRoot, manifest.artifactHashes, 'candidate-artifact')
  problems.push(...await verifyPinnedMap(repo, manifest.sourcePins, 'candidate-source'))

  const schemaManifestPath = 'schema-candidate-v1/manifest.json'
  const schemaBytes = await readFile(join(absoluteRoot, schemaManifestPath))
  const schema = JSON.parse(schemaBytes)
  problems.push(...await verifyPinnedMap(join(absoluteRoot, 'schema-candidate-v1'), schema.artifactHashes, 'schema-artifact'))
  problems.push(...await verifyPinnedMap(repo, schema.sourcePins, 'schema-source'))

  const predecessorPath = 'schema-candidate-v1/ledger64-predecessor/migration64/manifest.json'
  const predecessorBytes = await readFile(join(absoluteRoot, predecessorPath))
  const predecessor = JSON.parse(predecessorBytes)
  const predecessorRoot = join(absoluteRoot, 'schema-candidate-v1/ledger64-predecessor/migration64')
  problems.push(...await verifyPinnedMap(predecessorRoot, predecessor.hashes, 'migration64-artifact'))
  problems.push(...await verifyPinnedMap(repo, predecessor.sourceHashes, 'migration64-source'))

  const sql = []
  for (const stage of migrationArtifacts) {
    const sourcePin = stage.version === 64 ? predecessor.sourceHashes[stage.source] : schema.sourcePins[stage.source]
    const artifactPrefix = stage.version === 64 ? '' : stage.base.replace(/^schema-candidate-v1\//, '') + '/'
    const hashFor = (name) => stage.version === 64
      ? predecessor.hashes[name]
      : schema.artifactHashes[artifactPrefix + name]
    const installName = stage.version === 64 ? 'install.sql' : 'install.sql'
    const verifierName = stage.version === 64 ? '90-verify.sql' : '90-verify.sql'
    const installSha256 = hashFor(installName)
    const verifierSha256 = hashFor(verifierName)
    const packagedSourceSha256 = stage.version === 64
      ? null
      : schema.artifactHashes[artifactPrefix + 'source.sql']
    const packagedMigrationSha256 = stage.version === 64
      ? null
      : schema.artifactHashes[artifactPrefix + 'migration.sql']
    if (!sourcePin || !installSha256 || !verifierSha256) problems.push(`migration-${stage.version}:required-hash-missing`)
    sql.push({
      version: stage.version,
      source: { path: stage.source, sha256: sourcePin },
      installer: { path: `${stage.base}/install.sql`, sha256: installSha256 },
      verifier: { path: `${stage.base}/90-verify.sql`, sha256: verifierSha256 },
      ...(packagedSourceSha256 ? { packagedSource: { path: `${stage.base}/source.sql`, sha256: packagedSourceSha256 } } : {}),
      ...(packagedMigrationSha256 ? { packagedMigration: { path: `${stage.base}/migration.sql`, sha256: packagedMigrationSha256 } } : {}),
    })
  }
  return {
    candidateRoot: absoluteRoot,
    candidateManifestSha256: sha(bytes),
    manifest,
    migrationHashes: sql,
    integrity: problems.length === 0 ? 'PASS' : 'FAIL',
    problems,
  }
}

export async function prepareOwnerAuthorization(output = authorizationPath) {
  const target = resolve(output)
  if (!target.startsWith(resolve('.local/beta-readiness') + '/')) throw new Error('SCHEMA_AUTHORIZATION_PATH_REJECTED')
  const candidate = await inspectCandidate()
  if (candidate.integrity !== 'PASS') throw new Error('SCHEMA_CANDIDATE_INTEGRITY')
  try {
    await lstat(target)
    throw new Error('SCHEMA_AUTHORIZATION_OUTPUT_EXISTS')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  const authorization = {
    schema_version: 1,
    target_project: 'exampleprojectrefabc',
    permitted_scope: { migrations: [64, 65, 66], order: [64, 65, 66], operations: ['install once', 'independent read-only verify after each'] },
    owner_authorization: {
      status: 'EXPLICITLY_AUTHORIZED',
      provenance: 'Owner instruction in this conversation authorizes this schema-only 64→65→66 sequence and conditionally authorizes the broader production release.',
      received_on: '2026-11-16',
      broader_release: 'AUTHORIZED_CONDITIONALLY; every stated release, safety, legal and privacy gate remains in force.',
    },
    candidate: {
      path: candidatePath,
      manifest_sha256: candidate.candidateManifestSha256,
      approved_flag: false,
      installable_flag: false,
      immutable: true,
    },
    migration_hashes: candidate.migrationHashes,
    technical_qualification: {
      recorded_result: candidate.manifest.qualification,
      fixture_scope: 'Reduced disposable PGlite fixture; this is not native multi-session PostgreSQL qualification.',
      independent_session_concurrency: 'NOT_QUALIFIED',
    },
    independent_review: { status: 'NOT_CLAIMED', evidence: null },
    installability: { status: 'BLOCKED', reasons: ['Independent native PostgreSQL 17.11 multi-session migration-66 concurrency qualification is incomplete.'] },
    safeguards: { hosted_sql_executed: false, deployments_authorized_by_this_record: false, activation_authorized_by_this_record: false },
  }
  const authBytes = Buffer.from(JSON.stringify(authorization, null, 2) + '\n')
  const recordManifest = {
    schema_version: 1,
    record_type: 'owner-schema-install-authorization',
    owner_authorization_sha256: sha(authBytes),
    candidate_manifest_sha256: candidate.candidateManifestSha256,
    migration_installer_and_verifier_hashes: candidate.migrationHashes,
    owner_authorized_scope: [64, 65, 66],
    independent_review: 'NOT_CLAIMED',
    installable: false,
  }
  const manifestBytes = Buffer.from(JSON.stringify(recordManifest, null, 2) + '\n')
  await mkdir(target, { recursive: true, mode: 0o700 })
  await writeFile(join(target, 'owner-authorization.json'), authBytes, { mode: 0o600, flag: 'wx' })
  await writeFile(join(target, 'manifest.json'), manifestBytes, { mode: 0o600, flag: 'wx' })
  return { path: target, ownerAuthorizationSha256: sha(authBytes), manifestSha256: sha(manifestBytes), candidateManifestSha256: candidate.candidateManifestSha256, installable: false }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.length !== 2) throw new Error('NO_ARGUMENTS_SUPPORTED')
  prepareOwnerAuthorization().then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(/^[A-Z0-9_]+$/.test(error.message) ? error.message : 'SCHEMA_AUTHORIZATION_PREPARATION_FAILED')
    process.exitCode = 1
  })
}
