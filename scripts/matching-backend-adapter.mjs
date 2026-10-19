// Backend-only PostgreSQL transport. No connection is opened by this module.
// Supply a transaction callback from a separately provisioned TLS database client.
// The LOGIN identity must be NOINHERIT, with only matching_contract_worker membership.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)
const integer=v=>Number.isSafeInteger(v)&&v>0
const signatures={
 tick:['matching_automation_tick',['uuid?']],claim:['operational_claim',['uuid','uuid','digest']],
 store:['operational_store',['uuid','uuid','integer','integer','uuid','json']],
 publish:['operational_publish',['uuid','uuid','integer','integer','uuid']],
 failure:['matching_record_failure',['uuid','integer','integer','category']],
}
export function createMatchingBackend({transaction}){
 if(typeof transaction!=='function')throw Error('backend_transaction_required')
 async function call(operation,args){
  const spec=signatures[operation];if(!spec||args.length!==spec[1].length)throw Error('backend_operation')
  const values=args.map((value,i)=>{
   const type=spec[1][i]
   if(type==='json'){const text=JSON.stringify(value);if(Buffer.byteLength(text)>65536)throw Error('backend_payload_limit');return text}
   if((type==='uuid'&&!uuid(value))||(type==='uuid?'&&value!==null&&!uuid(value))||
    (type==='integer'&&!integer(value))||(type==='digest'&&!(typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)))||
    (type==='category'&&!['input','capacity','solver','validation','worker','database'].includes(value)))throw Error('backend_argument')
   return value
  })
  const cast=type=>type.startsWith('uuid')?'uuid':type==='integer'?'bigint':type==='json'?'jsonb':'text'
  try{return await transaction(async connection=>{
   await connection.query("set local role matching_contract_worker;set local lock_timeout='5s';set local statement_timeout='15s';set local transaction_timeout='15s'")
   const result=await connection.query(`select private.${spec[0]}(${spec[1].map((type,i)=>`$${i+1}::${cast(type)}`).join(',')}) as value`,values)
   if(!result?.rows||result.rows.length!==1)throw Error('database_result')
   return result.rows[0].value
  })}catch(error){throw Error(/^([0-9A-Z]{5})$/.test(error?.code??'')?'database_'+error.code:'backend_unavailable')}
 }
 return {tick:(root=null)=>call('tick',[root]),claim:(...args)=>call('claim',args),store:(...args)=>call('store',args),publish:(...args)=>call('publish',args),failure:(...args)=>call('failure',args)}
}
