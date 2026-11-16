import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { authorizationPath, candidateManifestSha256, inspectCandidate } from '../scripts/open-beta/schema-owner-authorization.mjs'
import { validateNativeQualification } from '../scripts/open-beta/qualify-schema-owner-authorization.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

test('owner schema authorization binds the immutable, verified 64→65→66 candidate', async () => {
  const result = await inspectCandidate()
  assert.equal(result.integrity, 'PASS')
  assert.equal(result.candidateManifestSha256, candidateManifestSha256)
  assert.equal(result.manifest.approved, false)
  assert.equal(result.manifest.installable, false)
  assert.deepEqual(result.manifest.dependencyChain, [64, 65, 66])
  assert.deepEqual(result.migrationHashes.map(stage => stage.version), [64, 65, 66])
  for (const stage of result.migrationHashes) {
    assert.match(stage.source.sha256, /^[a-f0-9]{64}$/)
    assert.match(stage.installer.sha256, /^[a-f0-9]{64}$/)
    assert.match(stage.verifier.sha256, /^[a-f0-9]{64}$/)
  }
})

test('authorization record separates owner permission, qualification and review, and stays fail closed', async () => {
  const authBytes = await readFile(join(authorizationPath, 'owner-authorization.json'))
  const manifestBytes = await readFile(join(authorizationPath, 'manifest.json'))
  const auth = JSON.parse(authBytes)
  const manifest = JSON.parse(manifestBytes)
  assert.equal(sha(authBytes), manifest.owner_authorization_sha256)
  assert.equal(auth.candidate.manifest_sha256, candidateManifestSha256)
  assert.deepEqual(auth.permitted_scope.migrations, [64, 65, 66])
  assert.equal(auth.owner_authorization.status, 'EXPLICITLY_AUTHORIZED')
  assert.equal(auth.technical_qualification.independent_session_concurrency, 'NOT_QUALIFIED')
  assert.equal(auth.independent_review.status, 'NOT_CLAIMED')
  assert.equal(auth.installability.status, 'BLOCKED')
  assert.equal(manifest.installable, false)
})

test('native qualification unlocks only the hash-bound schema preflight step without claiming review', async () => {
  const evidence = JSON.parse(await readFile('.local/beta-readiness/migration66-native-concurrency-20261116/qualification.json', 'utf8'))
  assert.equal(validateNativeQualification(evidence), true)
  const root = '.local/beta-readiness/schema64-66-owner-authorization-native-qualified-20261116'
  const recordBytes = await readFile(join(root, 'installation-authorization.json'))
  const manifestBytes = await readFile(join(root, 'manifest.json'))
  const record = JSON.parse(recordBytes)
  const manifest = JSON.parse(manifestBytes)
  assert.equal(sha(recordBytes), manifest.installation_authorization_sha256)
  assert.equal(record.candidate.manifest_sha256, candidateManifestSha256)
  assert.equal(record.technical_qualification.status, 'PASS')
  assert.equal(record.installability.status, 'READY_FOR_FRESH_HOSTED_PREFLIGHT')
  assert.equal(record.independent_review.status, 'NOT_CLAIMED')
  assert.equal(record.candidate.approved_flag, false)
  assert.equal(record.candidate.installable_flag, false)
  assert.equal(manifest.state, 'READY_FOR_FRESH_HOSTED_PREFLIGHT')
  assert.equal(manifest.native_qualification_sha256, sha(await readFile('.local/beta-readiness/migration66-native-concurrency-20261116/qualification.json')))
  const invalid = structuredClone(evidence)
  invalid.cases.sameUser.counts.admissions = 2
  assert.throws(() => validateNativeQualification(invalid), /NATIVE_SAME_USER_DUPLICATE/)
})
