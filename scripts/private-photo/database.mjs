// Local backend only. Never imported by React. No arbitrary SQL/API input.
import {assertLocalDocker,psql,sqlLiteral as q} from '../matching-worker-local-db.mjs'
export const BUCKET='private-profile-photos'
export function createPhotoDatabase(query){
 return async function photoDb(name,...args){
  const types={photo_status:1,photo_read:1,photo_prepare:7,photo_apply:2,photo_abort:2,photo_debt:2,photo_deleted:3,photo_finish:2,photo_recovery_list:0,photo_gallery_status:1,photo_gallery_read:2,photo_gallery_prepare:8,photo_peer_gallery:2,photo_peer_read:3}
  if(!Object.hasOwn(types,name)||types[name]!==args.length)throw Error('photo_database_contract')
  const sql=args.map(x=>x===null?'null':q(x)).join(',')
  const value=await query(`set local role photo_storage_backend;select private.${name}(${sql});`)
  return value?JSON.parse(value):null
 }
}
export const photoDb=createPhotoDatabase(sql=>psql(sql,{role:null}))
export function localStorageKey(){
  assertLocalDocker()
  const c=assertLocalDocker().inspect('storage')
  const key=c.Config.Env.find(x=>x.startsWith('SERVICE_KEY='))?.slice(12)
  if(!key)throw Error('local_storage_key_required')
  return key // In server memory only; never print, persist or pass to decoder.
}
