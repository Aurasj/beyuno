import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const sql=readFileSync(new URL('../supabase/pending-migrations/20261117130000_one_time_owner_bootstrap.sql',import.meta.url),'utf8')

test('bootstrap stores only a digest and is private, single-row and single-use',()=>{
 assert.match(sql,/create table private\.owner_bootstrap\s*\([\s\S]*email_digest text not null[\s\S]*expires_at timestamptz not null[\s\S]*used_at timestamptz[\s\S]*used_by uuid/)
 assert.match(sql,/alter table private\.owner_bootstrap enable row level security/)
 assert.match(sql,/revoke all on private\.owner_bootstrap from public,anon,authenticated,service_role,supabase_auth_admin/)
 assert.match(sql,/email_digest=encode\(sha256\(convert_to\(lower\(btrim\(p_email\)\),'UTF8'\)\),'hex'\)/)
 assert.match(sql,/check \(\(used_at is null\)=\(used_by is null\)\)/)
})

test('only a trusted database-owner session can configure a short bootstrap while registration is closed',()=>{
 assert.match(sql,/perform private\.beta_owner\(\);/)
 assert.match(sql,/p_confirmation is distinct from 'owner-approved-one-time-moderator-bootstrap'/)
 assert.match(sql,/p_expires_at>clock_timestamp\(\)\+interval '30 minutes'/)
 assert.match(sql,/exists\(select 1 from private\.safety_moderators where active\)/)
 assert.match(sql,/where r\.singleton and not r\.enabled and not r\.google_enabled/)
 assert.match(sql,/or exists\(select 1 from private\.owner_bootstrap where used_at is not null\)/)
 assert.match(sql,/revoke all on function private\.configure_owner_bootstrap\(text,timestamp with time zone,uuid,text\) from public,anon,authenticated,service_role,supabase_auth_admin/)
})

test('Auth hook keeps public signup closed and admits only the exact bootstrapped email',()=>{
 assert.match(sql,/owner_path:=provider='email' and private\.owner_bootstrap_matches\(email\)/)
 assert.match(sql,/not private\.public_registration_open\(provider='google'\) and not owner_path/)
 assert.match(sql,/if provider='google' then return '\{\}'::jsonb;end if;/)
 assert.match(sql,/private\.owner_bootstrap_legal\(email,d/)
 assert.match(sql,/private\.public_registration_legal\(d/)
 assert.match(sql,/message','Registration is closed\.'/)
})

test('Auth insertion atomically consumes the bootstrap before recording a normal confirmed-email account',()=>{
 assert.match(sql,/owner_path:=provider='email' and private\.owner_bootstrap_matches\(new\.email\)/)
 assert.match(sql,/update private\.owner_bootstrap set used_at=clock_timestamp\(\),used_by=new\.id/)
 assert.match(sql,/get diagnostics n=row_count;[\s\S]*if n<>1 then raise exception/)
 assert.match(sql,/insert into private\.public_registration_records\(user_id,provider,state,completed_at/)
 assert.match(sql,/insert into public\.profiles\(id,birth_date\) values\(new\.id,d\)/)
 assert.match(sql,/insert into public\.legal_acceptances\(user_id,document_id,document_type\)/)
})

test('candidate does not open registration, create a moderator or enroll the owner in matching',()=>{
 assert.doesNotMatch(sql,/update private\.public_registration_policy set enabled=true|insert into private\.safety_moderators|insert into private\.beta_admissions|insert into private\.matching_participation|authorize_production_round/i)
 assert.match(sql,/where r\.singleton and not r\.enabled and not r\.google_enabled/)
 assert.match(sql,/revoke all on function private\.owner_bootstrap_matches\(text\) from public,anon,authenticated,service_role,supabase_auth_admin/)
 assert.match(sql,/revoke all on function private\.owner_bootstrap_legal\(text,date,boolean,boolean,boolean,text,text,text,text\) from public,anon,authenticated,service_role,supabase_auth_admin/)
})


test('Edge function builder accepts only reviewed ledgers and defaults to installed production ledger69',()=>{
 const builder=readFileSync(new URL('../scripts/supabase-edge/build.mjs',import.meta.url),'utf8')
 assert.match(builder,/expectedLedger=69/)
 assert.match(builder,/\[66,67,68,69\]\.includes\(expectedLedger\)/)
 assert.doesNotMatch(builder,/expectedLedger!==68|expectedLedger\s*===?\s*(?:66|67)|\[66,67,68\]/)
})
