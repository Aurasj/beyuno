// Exact fixture-only teardown. No arbitrary IDs or browser API. Object deletion
// uses the Storage API before provenance-checked photo metadata is removed.
import assert from 'node:assert/strict'
import {owner,q,protectedData} from '../matching-synthetic-publication-fixtures.mjs'
import {fingerprints} from '../research/matching-publication-experiments.mjs'
export async function photoPreservation({gallery=true}={}){
 const tables=['auth.identities','private.profile_interests','private.profile_disclosure_enrollments','private.disclosure_notice_sessions','private.disclosure_enrollment_events','private.disclosure_enrollment_receipts','private.photo_accounts','private.photo_assets','private.photo_operations','storage.objects']
 if(gallery)tables.push('private.photo_gallery_items','private.photo_gallery_changes')
 if(await owner("select to_regclass('private.conversation_photo_approvals') is not null;")==='t')tables.push('private.conversation_photo_approvals','private.photo_approval_receipts')
 return {protected:await protectedData(),schema:await fingerprints(),extra:await owner('set local transaction_read_only=on;select jsonb_build_array('+tables.map(t=>`(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(t)::text,'' order by to_jsonb(t)::text),''))) from ${t} t)`).join(',')+');')}
}
export async function cleanupPhotoFixture(run,storage){
 assert.ok(run?.f?.round&&run.f.users.length>=2)
 const a=`array[${run.f.users.map(u=>q(u)+'::uuid').join(',')}]`
 // Provenance first, independently rechecked in the deletion transaction below.
 const rows=JSON.parse(await owner(`select private.synthetic_publication_provenance(${q(run.f.round)});
 do $$begin
 if not exists(select 1 from private.matching_shadow_scopes where round_id=${q(run.f.round)} and fixture_users @> ${a} and ${a} @> fixture_users) then raise exception 'Exact fixture required';end if;
 end$$;
 select coalesce(jsonb_agg(jsonb_build_object('key',object_key)),'[]') from private.photo_assets where user_id=any(${a});`))
 for(const row of rows)await storage.remove(row.key)
 await owner(`select pg_advisory_xact_lock(2101,1);select private.synthetic_publication_provenance(${q(run.f.round)});
 do $$begin
 if not exists(select 1 from private.matching_shadow_scopes where round_id=${q(run.f.round)} and fixture_users @> ${a} and ${a} @> fixture_users) then raise exception 'Exact fixture required';end if;
 if exists(select 1 from private.photo_assets a join storage.objects o on o.bucket_id='private-profile-photos' and o.name=a.object_key where a.user_id=any(${a})) then raise exception 'Storage cleanup incomplete';end if;
 end$$;
 delete from private.photo_approval_receipts where user_id=any(${a});
 delete from private.conversation_photo_approvals where user_id=any(${a});
 update private.photo_accounts set active_asset=null where user_id=any(${a});
 delete from private.photo_gallery_items where user_id=any(${a});
 delete from private.photo_assets where user_id=any(${a});
 delete from private.photo_gallery_changes where user_id=any(${a});
 delete from private.photo_operations where user_id=any(${a});
 delete from private.photo_accounts where user_id=any(${a});`)
}
