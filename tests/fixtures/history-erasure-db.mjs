// Disposable reduced PostgreSQL fixture. No protected runtime or network.
import {readFile} from 'node:fs/promises';import {privacyDatabase,functionSource} from './privacy-release-db.mjs';
export const historySource=await readFile('supabase/pending-migrations/20261111180235_bounded_history_erasure.sql','utf8');
export async function historyDatabase({install=true}={}){
const db=await privacyDatabase();const source=historySource;
 await db.exec(`alter table private.matching_rounds add column completed_at timestamptz,add column stale_at timestamptz;
 alter table private.matching_round_participants add column input_version bigint,add column age integer,add column gender text,add column preferred_genders text[],add column min_age integer,add column max_age integer,add column relationship_intention text,add column intent_flexibility boolean default false,add column blocked_ids uuid[] default '{}';
 create table private.operational_baselines(user_id uuid,scope_id uuid);
 create table private.operational_rounds(round_id uuid,mode text,scope_id uuid,state text,lease_until timestamptz,payload jsonb,result jsonb);
 create table private.operational_inputs(round_id uuid,user_id uuid,input_version bigint,candidate jsonb);
 create table private.matching_round_consents(round_id uuid,user_id uuid,revision bigint,min_age integer,max_age integer,intent_flexibility boolean,approved boolean);`)
 const original=await readFile('supabase/migrations/20261016010000_operational_release_authority.sql','utf8');await db.exec(functionSource(original,'private.operational_immutable'));await db.exec('revoke all on function private.operational_immutable() from public,anon,authenticated,service_role');await db.exec('create trigger old_immutable before update on private.operational_inputs for each row execute function private.operational_immutable();create trigger consent_immutable before update or delete on private.matching_round_consents for each row execute function private.matching_history_immutable()')
 if(install)await db.exec(source.replaceAll("current_database()<>'postgres'","current_database()<>'template1'"))
return db
}
