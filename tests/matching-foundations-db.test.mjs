import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

test('local matching foundations: permissions, participation, retries, cutoff and integrity (rollback)', { skip: process.env.RUN_LOCAL_MATCHING_DB_TESTS !== '1' }, async () => {
  const input = await readFile(new URL('./matching-foundations-db.sql', import.meta.url), 'utf8')
  try {
    execFileSync('docker', ['exec', '-i', 'supabase_db_dating-app', 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], { input, stdio: ['pipe', 'pipe', 'pipe'] })
  } catch (error) {
    throw new Error(`Local foundation SQL failed: ${error.stderr?.toString() ?? error.message}`)
  }
})
