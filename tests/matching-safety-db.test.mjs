import test from 'node:test'
import { readFile } from 'node:fs/promises'
import {localPsqlSync} from '../scripts/matching-worker-local-db.mjs'

test('local safety provisioning: atomic signup, authenticated lifecycle, preserved restrictions and approved reconciliation (rollback)', { skip: process.env.RUN_LOCAL_MATCHING_DB_TESTS !== '1' }, async () => {
  const input = await readFile(new URL('./matching-safety-db.sql', import.meta.url), 'utf8')
  try {
    localPsqlSync(input)
  } catch (error) {
    throw new Error(`Local safety SQL failed: ${error.stderr?.toString() ?? error.message}`)
  }
})
