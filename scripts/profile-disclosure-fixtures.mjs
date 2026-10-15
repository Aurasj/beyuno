// Private local test utilities, never imported into React. NEW fixtures only.
import assert from 'node:assert/strict'
import {owner,q} from './matching-synthetic-publication-fixtures.mjs'
export const POLICY='automatic-profile-disclosure-v1'
export const disclosureSql=cid=>`select public.get_conversation_disclosure(${q(cid)});`
export async function enroll(f,users=f.users){
 assert.ok(users.every(u=>f.users.includes(u)))
 await owner(users.map(u=>`select private.profile_disclosure_enroll_fixture(${q(f.round)},${q(u)});`).join(''))
}
export async function prepareProfiles(f,m){
 assert.ok([m.low,m.high].every(u=>f.users.includes(u)))
 await owner(`select private.lifecycle_gate();select private.synthetic_publication_provenance(${q(f.round)});
  update public.profiles set first_name=case when id=${q(m.low)} then 'River' else 'Sky' end,
   bio=case when id=${q(m.low)} then 'Quiet trails and books.' else 'Music and long walks.' end
  where id in(${q(m.low)},${q(m.high)});`)
}
export function checkDisclosure(d,level,{name,bio,age,absent=false,interests=[]}={}){
 assert.deepEqual(Object.keys(d).sort(),['authorized','disclosure_enabled','fields','photo_access','policy_version','unlocked_level'])
 assert.ok(d.authorized===true&&d.disclosure_enabled===true&&d.policy_version===POLICY)
 assert.equal(d.unlocked_level,level);assert.equal(d.photo_access,false)
 const keys=[...(level>=1?['interests']:[]),...(level<2||absent?[]:level<3||bio===null?['age','first_name']:['age','bio','first_name'])].sort()
 assert.deepEqual(Object.keys(d.fields).sort(),keys)
 // Do not print even synthetic profile values in assertion diagnostics.
 if(level>=1)assert.deepEqual(d.fields.interests,interests)
 if(keys.includes('first_name')){assert.ok(d.fields.first_name===name,'peer_name_projection');assert.ok(d.fields.age===age,'computed_age_projection')}
 if(keys.includes('bio'))assert.ok(d.fields.bio===bio,'peer_bio_projection')
}
export async function fixtureAge(m){
 return Number(await owner(`select extract(year from age((private.lifecycle_effective_now(${q(m.match)}) at time zone 'Europe/Bucharest')::date,date '1990-01-01'));`))
}
