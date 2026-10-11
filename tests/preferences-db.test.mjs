import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'

test('local PostgreSQL constraints, grants and RLS isolate preferences; all test changes roll back', { skip: process.env.RUN_LOCAL_PREFERENCES_DB_TESTS !== '1' }, async () => {
  const input = await readFile(new URL('./preferences-db.sql', import.meta.url), 'utf8')
  execFileSync('docker', ['exec', '-i', 'supabase_db_dating-app', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], { input, stdio: ['pipe', 'pipe', 'pipe'] })
})
