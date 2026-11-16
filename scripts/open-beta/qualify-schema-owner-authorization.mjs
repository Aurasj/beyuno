// Adds native PostgreSQL qualification evidence to the separate owner
// authorization without modifying the immutable release candidate or the
// original authorization record.
import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const repo = resolve('.')
const priorRoot = '.local/beta-readiness/schema64-66-owner-authorization-20261116'
const evidencePath = '.local/beta-readiness/migration66-native-concurrency-20261116/qualification.json'
const outputRoot = '.local/beta-readiness/schema64-66-owner-authorization-native-qualified-20261116'
const requiredMarkers = [
  'RELEASE59_COMMITTED', 'RELEASE59_READONLY_VERIFIED',
  'CONSENT60_COMMITTED', 'CONSENT60_READONLY_VERIFIED',
  'PRIVACY61_COMMITTED', 'PRIVACY61_READONLY_VERIFIED',
  'HISTORY62_COMMITTED', 'HISTORY62_READONLY_VERIFIED',
  'PMD63_COMMITTED', 'PMD63_READONLY_VERIFIED',
  'OPEN64_COMMITTED', 'OPEN64_READONLY_VERIFIED',
  'ONBOARD65_COMMITTED', 'M65_VERIFY_READONLY_VERIFIED',
  'PREFS66_COMMITTED', 'M66_VERIFY_READONLY_VERIFIED',
]

function requireThat(condition, code) {
  if (!condition) throw new Error(code)
}

export function validateNativeQualification(q) {
  requireThat(q?.status === 'PASSED', 'NATIVE_QUALIFICATION_STATUS')
  requireThat(q.postgresVersion === 'postgres (PostgreSQL) 17.11', 'NATIVE_POSTGRES_VERSION')
  requireThat(q.candidateManifestSha256 === '3892069d29e8b94b13993f3884935df9b3d3ffc7a58c5df46c45044da739a353', 'NATIVE_CANDIDATE_PIN')
  requireThat(q.candidateArtifacts === 612 && q.sourcePins === 11, 'NATIVE_CANDIDATE_INTEGRITY_SCOPE')
  requireThat(q.baselineLedger === 63 && q.baselineFingerprint === 'f86db9b45fd464514ab2e17256954cdc122908d5d7d52fe8fc1cd38d12b398a7', 'NATIVE_BASELINE_LEDGER')
  requireThat(q.installedLedger === 66 && q.fixtureDestroyed === true, 'NATIVE_FINAL_LEDGER')
  requireThat(q.serverInstance?.includes('isolated temporary PostgreSQL cluster') && q.serverInstance.includes('Unix socket only'), 'NATIVE_INSTANCE_SCOPE')
  requireThat(q.independentConnections?.count >= 8 && q.independentConnections.distinct === true, 'NATIVE_INDEPENDENT_CONNECTIONS')
  requireThat(new Set(q.independentConnections.pids).size === q.independentConnections.pids.length, 'NATIVE_PID_DUPLICATE')
  requireThat(q.unexpectedErrors === 0 && q.hostedConnections === 0 && q.credentialsRead === false && q.protectedRuntimeAccess === false, 'NATIVE_SAFETY_BOUNDARY')
  requireThat(q.candidateByteIdenticalAfter === true, 'NATIVE_CANDIDATE_MUTATION')
  requireThat(requiredMarkers.every(marker => q.markers?.includes(marker)), 'NATIVE_MIGRATION_MARKERS')
  requireThat(q.cases?.sameUser?.count === 8 && q.cases.sameUser.synchronizedWaiters === 8, 'NATIVE_SAME_USER_RACE')
  requireThat(q.cases.sameUser.counts?.admissions === 1 && q.cases.sameUser.counts?.participation === 1 && q.cases.sameUser.counts?.preferences === 1, 'NATIVE_SAME_USER_DUPLICATE')
  requireThat(q.cases?.differentUsers?.count === 8 && q.cases.differentUsers.synchronizedWaiters === 8 && q.cases.differentUsers.accountCounts?.length === 8, 'NATIVE_DIFFERENT_USER_RACE')
  requireThat(q.cases.differentUsers.accountCounts.every(c => c.admissions === 1 && c.participation === 1 && c.preferences === 1), 'NATIVE_DIFFERENT_USER_COUNTS')
  requireThat(q.cases?.rollbackRetry === 'PASS', 'NATIVE_ROLLBACK_RETRY')
  requireThat(q.cases?.legacyAndCapacity?.legacyAdmissionPreserved === true && q.cases.legacyAndCapacity.legacyIncludedInPermit === false && q.cases.legacyAndCapacity.permittedCohortSize === 32, 'NATIVE_LEGACY_CAPACITY')
  requireThat(q.cases?.closedGates?.production_enabled === false && q.cases.closedGates.push_enabled === false && q.cases.closedGates.registration_enabled === false, 'NATIVE_GATES_OPEN')
  return true
}

export async function prepareQualifiedAuthorization() {
  const candidate = await (await import('./schema-owner-authorization.mjs')).inspectCandidate()
  requireThat(candidate.integrity === 'PASS', 'CANDIDATE_INTEGRITY')
  const priorAuthBytes = await readFile(join(priorRoot, 'owner-authorization.json'))
  const priorManifestBytes = await readFile(join(priorRoot, 'manifest.json'))
  const priorAuth = JSON.parse(priorAuthBytes)
  const priorManifest = JSON.parse(priorManifestBytes)
  requireThat(sha(priorAuthBytes) === priorManifest.owner_authorization_sha256, 'OWNER_AUTH_HASH')
  requireThat(sha(priorManifestBytes) === '7e2d3a6de2f3de7ae1b69f6f826fcd75c1256668a39ff13a2c19ea188ea719f6', 'OWNER_AUTH_MANIFEST_HASH')
  requireThat(priorAuth.owner_authorization?.status === 'EXPLICITLY_AUTHORIZED', 'OWNER_AUTH_MISSING')
  requireThat(priorAuth.target_project === 'exampleprojectrefabc' && JSON.stringify(priorAuth.permitted_scope?.order) === JSON.stringify([64, 65, 66]), 'OWNER_AUTH_SCOPE')
  requireThat(priorAuth.candidate?.manifest_sha256 === candidate.candidateManifestSha256 && priorAuth.candidate.approved_flag === false && priorAuth.candidate.installable_flag === false, 'OWNER_AUTH_CANDIDATE')
  const evidenceBytes = await readFile(evidencePath)
  const evidence = JSON.parse(evidenceBytes)
  validateNativeQualification(evidence)
  for (const item of evidence.executedArtifactHashes) {
    const artifactBytes = await readFile(join(repo, item.path))
    requireThat(sha(artifactBytes) === item.sha256, 'EXECUTED_ARTIFACT_HASH')
  }

  const target = resolve(outputRoot)
  requireThat(target.startsWith(resolve('.local/beta-readiness') + '/'), 'AUTH_OUTPUT_PATH')
  try { await lstat(target); throw new Error('QUALIFIED_AUTH_OUTPUT_EXISTS') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const record = {
    schema_version: 1,
    record_type: 'owner-authorized-schema-installation-after-native-qualification',
    target_project: 'exampleprojectrefabc',
    owner_authorization: {
      status: 'EXPLICITLY_AUTHORIZED',
      source_record_sha256: sha(priorAuthBytes),
      source_manifest_sha256: sha(priorManifestBytes),
      permitted_scope: { migrations: [64, 65, 66], order: [64, 65, 66], operations: ['install each migration once', 'independently verify before proceeding'] },
      broader_release: 'CONDITIONAL; all essential safety, privacy, provider and operational gates remain in force.',
    },
    candidate: {
      path: candidate.candidateRoot,
      manifest_sha256: candidate.candidateManifestSha256,
      approved_flag: false,
      installable_flag: false,
      modified: false,
    },
    migration_hashes: priorAuth.migration_hashes,
    technical_qualification: {
      status: 'PASS',
      postgres_version: evidence.postgresVersion,
      evidence_path: evidencePath,
      evidence_sha256: sha(evidenceBytes),
      independent_sessions: evidence.independentConnections.count,
      distinct_backend_pids: evidence.independentConnections.pids,
      migration_markers: requiredMarkers,
      fixture_destroyed: evidence.fixtureDestroyed,
      production_gates_closed_in_fixture: true,
    },
    independent_review: { status: 'NOT_CLAIMED', evidence: null },
    installability: { status: 'READY_FOR_FRESH_HOSTED_PREFLIGHT', hosted_preflight_required: true },
    safeguards: { hosted_sql_executed_by_preparation: false, deployment_authorized_by_this_record: false, activation_authorized_by_this_record: false },
  }
  const recordBytes = Buffer.from(JSON.stringify(record, null, 2) + '\n')
  const manifest = {
    schema_version: 1,
    record_type: 'hash-bound-schema-installation-authorization',
    candidate_manifest_sha256: candidate.candidateManifestSha256,
    owner_authorization_manifest_sha256: sha(priorManifestBytes),
    owner_authorization_sha256: sha(priorAuthBytes),
    native_qualification_sha256: sha(evidenceBytes),
    installation_authorization_sha256: sha(recordBytes),
    migration_installer_verifier_hashes: priorAuth.migration_hashes.map(m => ({ version: m.version, source: m.source.sha256, installer: m.installer.sha256, verifier: m.verifier.sha256 })),
    independent_review: 'NOT_CLAIMED',
    authorization: 'EXPLICITLY_AUTHORIZED_FOR_ORDERED_SCHEMA_ONLY_INSTALLATION',
    state: 'READY_FOR_FRESH_HOSTED_PREFLIGHT',
  }
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n')
  await mkdir(target, { recursive: true, mode: 0o700 })
  await writeFile(join(target, 'installation-authorization.json'), recordBytes, { mode: 0o600, flag: 'wx' })
  await writeFile(join(target, 'manifest.json'), manifestBytes, { mode: 0o600, flag: 'wx' })
  return { path: target, manifestSha256: sha(manifestBytes), authorizationSha256: sha(recordBytes), state: manifest.state }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.length !== 2) throw new Error('NO_ARGUMENTS_SUPPORTED')
  prepareQualifiedAuthorization().then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(/^[A-Z0-9_]+$/.test(error.message) ? error.message : 'QUALIFIED_AUTHORIZATION_PREPARATION_FAILED')
    process.exitCode = 1
  })
}
