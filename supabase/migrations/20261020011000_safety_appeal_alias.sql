-- Forward-only correction: qualify Auth alias independently of the appeal row variable.
select pg_advisory_xact_lock(2101,1);
create or replace function public.review_safety_appeal(p_appeal uuid,p_expected_revision bigint,p_outcome text,p_reduction text,p_note text,p_confirm boolean,p_request_id uuid,p_exceptional boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.safety_moderator();a private.safety_appeals;s private.safety_sanctions;r private.safety_reports;args jsonb;receipt jsonb;independent boolean;other_available boolean;new_end timestamptz;begin
 args:=jsonb_build_array(p_appeal,p_expected_revision,p_outcome,p_reduction,p_note,p_confirm,p_exceptional);receipt:=private.safety_receipt(u,p_request_id,'appeal_decision',args);if receipt is not null then return receipt;end if;
 select * into a from private.safety_appeals where id=p_appeal for update;select * into s from private.safety_sanctions where id=a.sanction_id for update;r:=private.safety_case(s.report_id,u);
 if a.revision is distinct from p_expected_revision or (a.state<>'pending' and not coalesce(p_exceptional,false)) then raise exception using errcode='40001';end if;
 if p_confirm is distinct from true or p_exceptional is null or p_outcome is null or p_outcome not in('uphold','reduce','overturn') then raise exception using errcode='22023';end if;
 p_note:=private.safety_text(p_note,case when p_exceptional then 50 else 20 end);
 if p_exceptional and not exists(select 1 from private.safety_moderators where user_id=u and can_reconsider and active) then raise exception using errcode='42501';end if;
 independent:=u<>s.moderator_id;
 select exists(select 1 from private.safety_moderators m join auth.users acct on acct.id=m.user_id join private.matching_account_state z on z.user_id=m.user_id
 where m.active and m.user_id<>s.moderator_id and m.user_id not in(r.reporter_id,r.target_id) and not private.safety_restricted(m.user_id)
 and acct.email_confirmed_at is not null and acct.deleted_at is null and not acct.is_anonymous and (acct.banned_until is null or acct.banned_until<=clock_timestamp())
 and z.suspended_at is null and z.deleting_at is null and not z.safety_excluded) into other_available;
 if not independent and other_available then raise exception using errcode='42501',message='Independent review is available.';end if;
 if p_outcome='overturn' then update private.safety_sanctions set state='overturned',revision=revision+1 where id=s.id;
 elsif p_outcome='reduce' then
 new_end:=((s.started_at at time zone 'UTC')+case p_reduction when '24h' then interval '24 hours' when '7d' then interval '168 hours' when '30d' then interval '720 hours' end) at time zone 'UTC';
 if new_end is null or s.expires_at is not null and new_end>=s.expires_at then raise exception using errcode='22023',message='Choose a shorter supported duration.';end if;
 update private.safety_sanctions set kind=p_reduction,expires_at=new_end,state=case when s.state='overturned' then 'overturned' when s.state='expired' or private.safety_now()>=new_end then 'expired' else 'active' end,revision=revision+1 where id=s.id;
 end if;
 -- Never reapply an expired/overturned sanction or reopen a terminal relationship.
 perform private.safety_refresh(s.user_id);perform private.safety_changed(s.user_id);
 update private.matching_participation set eligible_from_round_date=greatest(eligible_from_round_date,private.matching_next_round(private.safety_now())) where user_id=s.user_id and enabled and not private.safety_restricted(s.user_id);
 update private.safety_appeals set state=p_outcome,reviewed_at=private.safety_now(),reviewer_id=u,independent_review=independent,revision=revision+1 where id=a.id;
 insert into private.safety_audit(actor_id,report_id,action,note,decision,resulting_expires_at,independent_review) values(u,r.id,case when p_exceptional then 'reconsider' else 'appeal_decision' end,p_note,p_outcome,(select expires_at from private.safety_sanctions where id=s.id),independent);
 perform private.safety_notice(s.id,p_outcome,independent);
 return private.safety_save_receipt(u,p_request_id,'appeal_decision',args,jsonb_build_object('recorded',true));
end$$;

