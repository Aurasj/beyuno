select pg_advisory_xact_lock(2101,1);
create or replace function private.synthetic_publication_immutable() returns trigger language plpgsql set search_path='' as $$begin
 -- Generated columns are not populated in BEFORE UPDATE. They are derived from
 -- the immutable activation_at, never independently writable by a caller.
 if (to_jsonb(new)-array['state','observed_at','expires_at'])<>(to_jsonb(old)-array['state','observed_at','expires_at'])
 or old.state in ('activated','cancelled','failed')
 or (old.state='staging' and new.state<>'scheduled')
 or (old.state='scheduled' and new.state not in ('activated','cancelled','failed')) then
  raise exception using errcode='23514',message='Synthetic release identity is immutable.';
 end if;
 return new;
end$$;
