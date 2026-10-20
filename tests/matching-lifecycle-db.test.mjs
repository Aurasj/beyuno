import test from 'node:test'
import { readFile } from 'node:fs/promises'
import {localPsqlSync} from '../scripts/matching-worker-local-db.mjs'

test('local lifecycle SQL: outcomes, receipts, DST, deadlines, privacy, constraints and safety (rollback)', { skip: process.env.RUN_LOCAL_MATCHING_DB_TESTS !== '1' }, async () => {
  const input = await readFile(new URL('./matching-lifecycle-db.sql', import.meta.url), 'utf8')
  try {
    localPsqlSync(input)
  } catch(error) { throw new Error(error.stderr?.toString() ?? error.message) }
})
