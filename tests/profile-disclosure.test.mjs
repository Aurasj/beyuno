import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {parseDisclosureCommand} from '../scripts/profile-disclosure-acceptance.mjs'
test('disclosure acceptance requires an exact local synthetic command and rejects identities/targets',()=>{
 parseDisclosureCommand(['--local-synthetic-disclosure','acceptance'])
 for(const a of [[],['acceptance'],['--local-synthetic-disclosure','acceptance','user'],['--local-synthetic-disclosure','https://example.invalid']])assert.throws(()=>parseDisclosureCommand(a))
})
test('disclosure migration uses an explicit peer profile projection, never a profile wildcard',async()=>{
 const s=await readFile(new URL('../supabase/migrations/20261015020000_conversation_profile_disclosure.sql',import.meta.url),'utf8')
 assert.doesNotMatch(s,/select\s+\*|to_jsonb\s*\(\s*(?:p|profiles)\s*\)/i)
 assert.match(s,/select first_name,birth_date,case when level>=3 then bio else null end/)
})
