-- Photo notice copy correction only; NOT applied by the pinned 51-input startup.
-- Existing v1 consent remains valid for the unchanged automatic-profile-disclosure-v1
-- policy. It is NOT rewritten or treated as acceptance of v2. Future enrollment
-- still requires the current exact notice, fresh self-owned token and affirmation.
-- No data backfill, consent mutation, photo grant, RLS or publication change.
begin;
set local lock_timeout='5s';
set local statement_timeout='15s';
set local idle_in_transaction_session_timeout='20s';
select pg_advisory_xact_lock(2101,1);
do $upgrade$ begin
 if private.disclosure_notice_version() is distinct from 'profile-disclosure-notice-v1' then
  raise exception using errcode='22023',message='Unexpected disclosure notice version. Stop and review.';
 end if;
end $upgrade$;

create or replace function private.disclosure_notice_version() returns text
language sql immutable set search_path='' as $$select 'profile-disclosure-notice-v2'::text$$;

create or replace function private.disclosure_notice() returns jsonb
language sql immutable set search_path='' as $body$
 select $notice${"title":"Let the conversation reveal a little more","paragraphs":["With your choice to enroll, eligible details from your dating profile become available automatically at Levels 1–3. There is no confirmation button at each milestone.","Only the other authorized participant in your conversation can receive these details. Your conversations and messages do not become public.","Please leave contact details, precise locations and sensitive information out of your biography and other profile text.","Someone may remember or save information they have viewed. Withdrawing stops future authorized disclosure, but cannot reliably retrieve or erase what another person has already seen.","Your profile photos are private by default. Reaching Level 4 does not share them automatically. In an eligible conversation, sharing requires separate approval from both of you to share your current photos with each other.","You can withdraw your photo approval in that conversation. This stops future authorized photo access, but cannot take back photos someone has already seen or saved."],"milestones":[{"level":1,"total":5,"each":2,"fields":"Your selected interests and hobbies"},{"level":2,"total":10,"each":4,"fields":"Your first name and computed age, plus interests"},{"level":3,"total":15,"each":6,"fields":"Your short biography, plus earlier details"},{"level":4,"total":20,"each":8,"fields":"Photo-sharing eligibility only; photos stay private until you both approve"}],"choice":"I have reviewed this notice and my profile preview, and choose automatic profile disclosure.","pause":"Pausing future matching does not withdraw disclosure from an existing authorized conversation. You can withdraw disclosure separately here."}$notice$::jsonb
$body$;

-- Only these two reviewed notices describe the same identity-disclosure policy.
-- Retain revoked-state, policy, origin and fixture-round checks verbatim.
create or replace function private.profile_disclosure_active(u uuid,rid uuid default null) returns boolean
language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.profile_disclosure_enrollments e where e.user_id=u and e.revoked_at is null
 and e.policy_version='automatic-profile-disclosure-v1' and
 ((e.origin='informed_self' and e.notice_version in ('profile-disclosure-notice-v1','profile-disclosure-notice-v2'))
 or (e.origin='synthetic_fixture' and (rid is null or e.fixture_round=rid))))
$$;

-- Preserve v1 cutoff evidence as well as current eligibility. No events or
-- enrollment revisions are synthesized to promote an old acceptance to v2.
create or replace function private.disclosure_revision_at(u uuid,t timestamptz) returns bigint
language sql volatile security definer set search_path='' as $$
 select coalesce((select case when active and policy_version='automatic-profile-disclosure-v1'
 and (origin='synthetic_fixture' or notice_version in ('profile-disclosure-notice-v1','profile-disclosure-notice-v2')) then revision else 0 end
 from private.disclosure_enrollment_events where user_id=u and admitted_at<t order by admitted_at desc,revision desc limit 1),0)
$$;

-- CREATE OR REPLACE preserves the existing owners and restricted ACLs. No new
-- functions, grants or enrollment write paths are introduced. Tokens served under
-- v1 fail the unchanged current-version and notice-digest checks after upgrade.
commit;
