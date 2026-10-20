import { execFileSync,spawn } from 'node:child_process'
import {connectLocalDocker} from './local-docker.mjs'
export const sqlLiteral=value=>"'"+String(value).replaceAll("'","''")+"'"
export function assertLocalDocker() {
  return connectLocalDocker()
}
export const localPsqlArgs=()=>assertLocalDocker().psqlArgs()
export const localPsqlSync=input=>execFileSync('docker',localPsqlArgs(),{input,encoding:'utf8',timeout:30000,stdio:['pipe','pipe','pipe']})
export function assertSixProtectedAccounts() {
 const result=localPsqlSync('begin read only;select (select count(*) from auth.users)=6 and (select count(*)=1 and bool_and(not production_enabled) from private.operational_boundary);commit;').trim()
 if(result!=='t')throw Error('six_protected_accounts_and_publication_seal_required')
}
// Fixed local socket/container/database; deliberately no database URL argument.
export function psql(sql,{role='matching_shadow_worker',onOutput=()=>{},raw=false}={}) {
  const args=localPsqlArgs()
  return new Promise((resolve,reject)=>{
    const child=spawn('docker',args,{stdio:['pipe','pipe','pipe']})
    let stdout='',stderr=''; const timer=setTimeout(()=>child.kill(),20000)
    child.stdout.on('data',d=>{stdout+=d;onOutput(stdout)})
    child.stderr.on('data',d=>{stderr+=d})
    child.on('error',reject)
    child.on('close',code=>{clearTimeout(timer);if(code!==0&&!raw)reject(new Error(`database_${stderr.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1]??'failed'}`));else resolve(raw?{code,stdout,stderr}:stdout.trim())})
    child.stdin.end(`begin; set local lock_timeout='5s'; set local statement_timeout='15s'; ${role?'set local role matching_shadow_worker;':''} ${sql} commit;`)
  })
}
