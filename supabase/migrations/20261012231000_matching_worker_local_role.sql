-- Local owner explicitly assumes the NOLOGIN worker role. No browser/service
-- membership; Supabase's postgres role is not a superuser, so SET ROLE needs this.
grant matching_shadow_worker to postgres;
