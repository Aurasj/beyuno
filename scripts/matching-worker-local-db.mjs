import { execFileSync,spawn } from 'node:child_process'
export const sqlLiteral=value=>"'"+String(value).replaceAll("'","''")+"'"
let localEndpoint
export function assertLocalDocker() {
  if(process.env.DOCKER_HOST||process.env.DOCKER_CONTEXT)throw new Error('remote_docker_override_rejected')
  const host=JSON.parse(execFileSync('docker',['context','inspect','--format','{{json .Endpoints.docker.Host}}'],{encoding:'utf8'}).trim())
  if(!/^(npipe|unix):\/\//.test(host))throw new Error('local_docker_socket_required')
  const project=execFileSync('docker',['--host',host,'inspect','--format','{{ index .Config.Labels "com.supabase.cli.project" }}','supabase_db_dating-app'],{encoding:'utf8'}).trim()
  if(project!=='dating-app')throw new Error('unexpected_local_project')
  localEndpoint=host
}
// Fixed local socket/container/database; deliberately no database URL argument.
export function psql(sql,{role='matching_shadow_worker',onOutput=()=>{},raw=false}={}) {
  if(!localEndpoint)assertLocalDocker()
  return new Promise((resolve,reject)=>{
    const child=spawn('docker',['--host',localEndpoint,'exec','-i','supabase_db_dating-app','psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-Atq'],{stdio:['pipe','pipe','pipe']})
    let stdout='',stderr=''; const timer=setTimeout(()=>child.kill(),20000)
    child.stdout.on('data',d=>{stdout+=d;onOutput(stdout)})
    child.stderr.on('data',d=>{stderr+=d})
    child.on('error',reject)
    child.on('close',code=>{clearTimeout(timer);if(code!==0&&!raw)reject(new Error(`database_${stderr.match(/(?:ERROR|FATAL):\s+([0-9A-Z]{5}):/)?.[1]??'failed'}`));else resolve(raw?{code,stdout,stderr}:stdout.trim())})
    child.stdin.end(`begin; set local lock_timeout='5s'; set local statement_timeout='15s'; ${role?'set local role matching_shadow_worker;':''} ${sql} commit;`)
  })
}
