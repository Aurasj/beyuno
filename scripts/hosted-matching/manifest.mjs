// Same authoritative manifest decoder; no local runtime imports.
import {hash} from '../matching-worker-core.mjs'
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)
const genders=new Set(['man','woman','non_binary','self_describe','prefer_not_to_say'])
const candidateKeys=['age','excluded_ids','flex','gender','id','intention','max_age','min_age','preferred_genders','recentMatchCount','waitingDays'].sort().join(',')
export function decodeOperationalManifest(claim){
 if(typeof claim?.payload_text!=='string'||Buffer.byteLength(claim.payload_text)>1_000_000||hash(claim.payload_text)!==claim.digest)throw Error('manifest_integrity')
 const d=JSON.parse(claim.payload_text)
 if(d.schema!=='operational-v1'||d.policy!=='phase-4.0-operational'||d.deadline_policy!=='daily-fixed-expiration-v2'||d.capacity!==128||
  !uuid(d.round_id)||!/^\d{4}-\d{2}-\d{2}$/.test(d.round_date)||
  !Number.isSafeInteger(d.roster_count)||!Number.isInteger(d.eligible_count)||
  !Array.isArray(d.candidates)||!Array.isArray(d.edges)||d.eligible_count!==d.candidates.length||d.eligible_count>d.roster_count||d.roster_count<0||d.eligible_count>128)throw Error('manifest_shape')
 const ids=d.candidates.map(c=>c.id),sorted=[...ids].sort()
 if(new Set(ids).size!==ids.length||ids.some((id,i)=>!uuid(id)||id!==sorted[i]))throw Error('candidate_integrity')
 for(const c of d.candidates){
  if(Object.keys(c).sort().join(',')!==candidateKeys||!genders.has(c.gender)||!['long_term','casual','figuring_out'].includes(c.intention)||
   !Number.isInteger(c.min_age)||!Number.isInteger(c.max_age)||c.min_age<18||c.max_age>120||c.min_age>c.max_age||
   !Number.isSafeInteger(c.waitingDays)||c.waitingDays<0||!Number.isInteger(c.recentMatchCount)||c.recentMatchCount<0||c.recentMatchCount>7||
   !Number.isInteger(c.age)||c.age<18||c.age>120||!Array.isArray(c.excluded_ids)||
   c.excluded_ids.some(id=>!uuid(id))||new Set(c.excluded_ids).size!==c.excluded_ids.length||
   !Array.isArray(c.preferred_genders)||!c.preferred_genders.length||c.preferred_genders.length>5||
   new Set(c.preferred_genders).size!==c.preferred_genders.length||c.preferred_genders.some(g=>!genders.has(g))||typeof c.flex!=='boolean')throw Error('candidate_integrity')
 }
 const edges=new Set(),known=new Set(ids)
 for(const edge of d.edges){const key=JSON.stringify(edge);if(!Array.isArray(edge)||edge.length!==2||edge[0]>=edge[1]||!known.has(edge[0])||!known.has(edge[1])||edges.has(key))throw Error('edge_integrity');edges.add(key)}
 return d
}
