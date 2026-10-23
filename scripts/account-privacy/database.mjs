// Fixed privacy operations only. No caller SQL, email or arbitrary account deletion.
import {sqlLiteral} from '../matching-worker-local-db.mjs'
export function createPrivacyDatabase(query) {
  const arity={privacy_job:1,privacy_object_verified:2,privacy_finish_operational:1}
  return async (name,...args)=>{
    if(!Object.hasOwn(arity,name)||args.length!==arity[name])throw Error('privacy_database_contract')
    const value=await query(`set local role account_privacy_backend;select private.${name}(${args.map(sqlLiteral).join(',')});`,{readOnly:name==='privacy_job'})
    return JSON.parse(value)
  }
}
