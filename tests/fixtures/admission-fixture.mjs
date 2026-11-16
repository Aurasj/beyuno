import {readFile} from 'node:fs/promises'
import {sqlStatements} from '../../scripts/schema-installation/sql-boundaries.mjs'

const sourceFunction=(sql,signature)=>{
 const escaped=signature.replaceAll('.','\\.')
 const found=sqlStatements(sql).filter(s=>new RegExp('^create (?:or replace )?function '+escaped+'\\(','i').test(s.text))
 if(found.length!==1)throw Error(`ADMISSION_FIXTURE_SOURCE:${signature}`)
 return found[0].text.replace(/^create function /i,'create or replace function ')
}

export async function installAdmissionFixture(db){
 await db.exec(`
  alter table public.profiles add column first_name text;
  alter table public.profiles add column gender text;
  alter table public.profiles add column city text;
  alter table private.beta_admissions add column admitted_at timestamptz not null default clock_timestamp();
  alter table private.beta_admissions add column revision bigint not null default 1;
  alter table private.matching_account_state add column suspended_at timestamptz;
  drop table private.operational_baselines;
  create table private.operational_baselines(user_id uuid,scope_id uuid,first_date date,origin text);
  create table private.operational_fairness_heads(user_id uuid,through_date date,waiting_days bigint,revision bigint);
  drop table private.matching_participation;
  create table private.matching_participation(
   user_id uuid primary key,enabled boolean not null default false,eligible_from_round_date date,
   first_started_at timestamptz,second_chances_disclosure_version text
  );
  create table public.dating_preferences(user_id uuid primary key,preferred_genders text[] not null,min_age int not null,max_age int not null,relationship_intention text not null);
  create table private.production_round_permits(
   round_date date primary key,approval_id uuid not null unique,cohort uuid[] not null,
   evidence_digest text not null,authorized_at timestamptz not null default clock_timestamp(),revoked_at timestamptz
  );
  create table private.matching_rounds(id uuid primary key,state text,round_date date,cutoff_at timestamptz,stale_at timestamptz);
  create table private.operational_rounds(round_id uuid primary key,mode text,scope_id uuid,state text);
  create table private.operational_outcomes(user_id uuid,round_id uuid);
  create table private.matching_round_participants(user_id uuid,round_id uuid);
  create table private.operational_test_scopes(id uuid,root_round uuid);
  create or replace function private.matching_next_round(p_now timestamptz) returns date language sql immutable strict set search_path='' as $$
   select (p_now at time zone 'Europe/Bucharest')::date + case when (p_now at time zone 'Europe/Bucharest')::time>=time '19:55' then 1 else 0 end
  $$;
  create or replace function private.beta_owner() returns void language plpgsql security invoker set search_path='' as $$begin
   if session_user<>'postgres' or current_setting('role')<>'none' then raise exception using errcode='42501';end if;
  end$$;
  create or replace function private.operational_guard(rid uuid) returns void language plpgsql security definer set search_path='' as $$begin
   if session_user<>'postgres' or current_setting('role')<>'none'
    or not exists(select 1 from private.operational_rounds where round_id=rid and mode='production')
    or not exists(select 1 from private.beta_environment where singleton and clean_initialized)
   then raise exception using errcode='42501';end if;
  end$$;
 `)
 const foundation=await readFile('supabase/migrations/20261019010000_matching_beta_eligibility.sql','utf8')
 await db.exec(sourceFunction(foundation,'private.beta_auto_participate'))
 await db.exec(sourceFunction(foundation,'private.beta_setup_capture'))
 await db.exec(`create trigger zzzz_beta_setup after update on public.profiles for each row execute function private.beta_setup_capture();
  create trigger zzzz_beta_preferences_setup after insert or update on public.dating_preferences for each row execute function private.beta_setup_capture();`)
}
