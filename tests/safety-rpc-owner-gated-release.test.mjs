import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const migrationUrl=new URL('../supabase/pending-migrations/20261117150000_safety_rpc_owner_gated_release.sql',import.meta.url)
const migration=readFileSync(migrationUrl,'utf8')

const routines=[
 'submit_safety_report(uuid,text,text,uuid)',
 'submit_safety_appeal(uuid,text,uuid)',
 'get_moderation_queue(uuid)',
 'get_moderation_context(uuid,text,uuid)',
 'claim_moderation_report(uuid,bigint,uuid)',
 'decide_moderation_report(uuid,bigint,text,text,boolean,uuid)',
 'review_safety_appeal(uuid,bigint,text,text,text,boolean,uuid,boolean)',
]

test('safety RPC release is gated by one active eligible moderator',()=>{
 assert.match(migration,/select count\\(\\*\\) into active_count[\\s\\S]*from private\\.safety_moderators[\\s\\S]*where active;/)
 assert.match(migration,/if active_count<>1 or eligible_count<>1 then[\\s\\S]*raise exception/)
 assert.match(migration,/a\\.email_confirmed_at is not null/)
 assert.match(migration,/a\\.deleted_at is null/)
 assert.match(migration,/not a\\.is_anonymous/)
 assert.match(migration,/not private\\.safety_restricted\\(m\\.user_id\\)/)
 assert.match(migration,/z\\.suspended_at is null[\\s\\S]*z\\.deleting_at is null[\\s\\S]*not z\\.safety_excluded/)
})

test('only the seven reviewed RPCs receive authenticated execution',()=>{
 for(const signature of routines){
  assert.equal(migration.includes('grant execute on function public.'+signature+' to authenticated;'),true,signature)
  assert.equal(migration.includes('revoke all on function public.'+signature+' from public,anon,service_role;'),true,signature)
 }
 assert.equal((migration.match(/^grant execute on function /gm)||[]).length,routines.length)
 assert.doesNotMatch(migration,/to (?:public|anon|service_role)\\s*;/i)
})

test('candidate remains inert and does not alter roles, data or release switches',()=>{
 assert.doesNotMatch(migration,/insert\\s+into|update\\s+private\\.|delete\\s+from|create\\s+or\\s+replace|production_enabled|registration_policy/i)
 assert.equal(migrationUrl.pathname.includes('/supabase/pending-migrations/'),true)
})
