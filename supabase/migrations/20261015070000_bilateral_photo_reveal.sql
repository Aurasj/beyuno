-- Phase 3.1.4B. No backfill, publication change, browser Storage grant or media URL.
select pg_advisory_xact_lock(2101,1);
create table private.conversation_photo_approvals (
 conversation_id uuid not null references private.conversations(id) on delete restrict,
 user_id uuid not null references auth.users(id) on delete restrict,
 revision bigint not null check(revision>0), approved boolean not null,
 version_digest text not null, accepted_at timestamptz not null,
 primary key(conversation_id,user_id)
);
create table private.photo_approval_receipts (
 user_id uuid not null references auth.users(id) on delete restrict,
 request_id uuid not null, request_hash text not null, outcome jsonb not null,
 primary key(user_id,request_id)
);
alter table private.conversation_photo_approvals enable row level security;
alter table private.photo_approval_receipts enable row level security;
revoke all on private.conversation_photo_approvals,private.photo_approval_receipts from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;
create trigger photo_approval_gate before insert or update or delete on private.conversation_photo_approvals for each statement execute function private.matching_write_gate();
create trigger photo_approval_receipt_gate before insert or update or delete on private.photo_approval_receipts for each statement execute function private.matching_write_gate();

-- A grant concerns the owner's current immutable assets, not future uploads.
-- Enrollment revisions on BOTH sides prevent withdrawal/reenrollment reviving grants.
create function private.photo_approval_version(cid uuid,u uuid) returns text
language sql volatile security definer set search_path='' as $$
 select private.worker_hash(jsonb_build_array(cid,u,
  coalesce((select revision from private.photo_accounts where user_id=u),0),
  (select revision from private.profile_disclosure_enrollments where user_id=c.user_low),
  (select revision from private.profile_disclosure_enrollments where user_id=c.user_high)))
 from private.conversations c where c.id=cid and u in(c.user_low,c.user_high)
$$;
create function private.photo_reveal_eligible(cid uuid,u uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare m private.daily_matches;a bigint;b bigint;begin
 perform private.lifecycle_gate();m:=private.messaging_authorize(cid,u);
 select count(*) filter(where sender_id=m.user_low),count(*) filter(where sender_id=m.user_high) into a,b
 from private.messages where conversation_id=cid and sender_id in(m.user_low,m.user_high) and private.messaging_text_valid(body);
 perform private.messaging_admission_time(m);
 return a+b>=20 and a>=8 and b>=8 and private.profile_disclosure_active(m.user_low,m.round_id)
 and private.profile_disclosure_active(m.user_high,m.round_id)
 and private.disclosure_profile_eligible(m.user_low) and private.disclosure_profile_eligible(m.user_high);
end$$;
create function private.photo_approval_valid(cid uuid,u uuid) returns boolean
language sql volatile security definer set search_path='' as $$
 select exists(select 1 from private.conversation_photo_approvals a where a.conversation_id=cid and a.user_id=u
 and a.approved and a.version_digest=private.photo_approval_version(cid,u))
$$;
create function private.photo_reveal_state(cid uuid,u uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare eligible boolean;own boolean;both_ok boolean;m private.daily_matches;r bigint;begin
 eligible:=private.photo_reveal_eligible(cid,u);
 select * into m from private.daily_matches where conversation_id=cid;
 select revision into r from private.conversation_photo_approvals where conversation_id=cid and user_id=u;
 own:=eligible and private.photo_approval_valid(cid,u);
 both_ok:=own and private.photo_approval_valid(cid,case when u=m.user_low then m.user_high else m.user_low end);
 perform private.messaging_admission_time(m);
 return jsonb_build_object('eligible',eligible,'approved',own,'access',both_ok,'revision',coalesce(r,0));
end$$;
create function public.get_conversation_photo_approval(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$begin
 return private.photo_reveal_state(p_conversation,private.matching_verified_user());
end$$;
create function public.set_conversation_photo_approval(p_conversation uuid,p_approve boolean,p_expected_revision bigint,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=private.matching_verified_user();m private.daily_matches;a private.conversation_photo_approvals;
 r private.photo_approval_receipts;h text;result jsonb;t timestamptz;begin
 perform private.lifecycle_gate();
 if p_conversation is null or p_approve is null or p_expected_revision is null or p_expected_revision<0 or p_request_id is null then
  raise exception using errcode='22023',message='Invalid approval request.';end if;
 h:=private.worker_hash(jsonb_build_array(p_conversation,p_approve,p_expected_revision));
 select * into r from private.photo_approval_receipts where user_id=u and request_id=p_request_id;
 if found then
  if r.request_hash<>h then raise exception using errcode='22023',message='Request conflict.';end if;
  return r.outcome; -- A receipt acknowledges an old action; it is NEVER an access grant.
 end if;
 m:=private.messaging_authorize(p_conversation,u);
 select * into a from private.conversation_photo_approvals where conversation_id=p_conversation and user_id=u for update;
 if coalesce(a.revision,0)<>p_expected_revision then raise exception using errcode='PT409',message='Approval changed.';end if;
 if p_approve and not private.photo_reveal_eligible(p_conversation,u) then raise exception using errcode='42501',message='Relationship unavailable.';end if;
 t:=private.messaging_admission_time(m);
 insert into private.conversation_photo_approvals values(p_conversation,u,coalesce(a.revision,0)+1,p_approve,private.photo_approval_version(p_conversation,u),t)
 on conflict(conversation_id,user_id) do update set revision=excluded.revision,approved=excluded.approved,version_digest=excluded.version_digest,accepted_at=excluded.accepted_at;
 result:=jsonb_build_object('revision',coalesce(a.revision,0)+1,'approved',p_approve);
 insert into private.photo_approval_receipts values(u,p_request_id,h,result);
 return result;
end$$;

-- Backend receives caller identity ONLY from verified local Supabase Auth.
-- Never accepts a peer ID or a Storage key. Asset UUIDs are opaque version handles.
create function private.photo_peer_gallery(u uuid,cid uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m private.daily_matches;peer uuid;photos jsonb;v text;begin
 perform private.lifecycle_gate();m:=private.messaging_authorize(cid,u);
 if not (private.photo_reveal_state(cid,u)->>'access')::boolean then raise exception using errcode='42501',message='Relationship unavailable.';end if;
 peer:=case when u=m.user_low then m.user_high else m.user_low end;
 select coalesce(jsonb_agg(jsonb_build_object('handle',g.asset_id,'position',g.position,'primary',g.asset_id=a.active_asset) order by g.position),'[]')
 into photos from private.photo_gallery_rows(peer) g join private.photo_accounts a on a.user_id=peer
 join private.photo_assets p on p.id=g.asset_id and p.user_id=peer and p.state='active';
 v:=private.worker_hash(jsonb_build_array(private.photo_approval_version(cid,u),private.photo_approval_version(cid,peer),
  (select revision from private.conversation_photo_approvals where conversation_id=cid and user_id=u),
  (select revision from private.conversation_photo_approvals where conversation_id=cid and user_id=peer)));
 perform private.messaging_admission_time(m);
 return jsonb_build_object('version',v,'photos',photos);
end$$;
create function private.photo_peer_read(u uuid,cid uuid,handle uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g jsonb;m private.daily_matches;peer uuid;a private.photo_assets;begin
 g:=private.photo_peer_gallery(u,cid);
 if not exists(select 1 from jsonb_array_elements(g->'photos') p where p->>'handle'=handle::text) then
  raise exception using errcode='42501',message='Relationship unavailable.';end if;
 select * into m from private.daily_matches where conversation_id=cid;
 peer:=case when u=m.user_low then m.user_high else m.user_low end;
 select * into a from private.photo_assets where id=handle and user_id=peer and state='active';
 if a.id is null then raise exception using errcode='42501',message='Relationship unavailable.';end if;
 perform private.messaging_admission_time(m);
 return jsonb_build_object('version',g->>'version','key',a.object_key,'hash',a.content_hash,'bytes',a.byte_size);
end$$;
revoke all on function private.photo_approval_version(uuid,uuid),private.photo_reveal_eligible(uuid,uuid),private.photo_approval_valid(uuid,uuid),private.photo_reveal_state(uuid,uuid),
 public.get_conversation_photo_approval(uuid),public.set_conversation_photo_approval(uuid,boolean,bigint,uuid),private.photo_peer_gallery(uuid,uuid),private.photo_peer_read(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,matching_shadow_worker,photo_storage_backend;
grant execute on function public.get_conversation_photo_approval(uuid),public.set_conversation_photo_approval(uuid,boolean,bigint,uuid) to authenticated;
grant execute on function private.photo_peer_gallery(uuid,uuid),private.photo_peer_read(uuid,uuid,uuid) to photo_storage_backend;
