// Terminal failures contain only fixed identifiers and check statuses, never raw errors.
const preflightStages=[
 'invocation','environment','machine_policy','startup_inputs','operation_state',
 'storage_paths','runtime_permissions','docker_context','runtime_inputs','docker_socket',
 'system_inputs','service_metadata','port_availability','docker_api','daemon_identity',
 'storage_provenance','daemon_version','project_inventory','cli_validation','audit_write',
]
const startupStages=['terminal','initial_preflight','startup_lock','revalidation','startup_command','startup_receipt','startup_execution','startup_finalize']
const freshStages=[...preflightStages.filter(s=>!['startup_inputs','operation_state','port_availability','cli_validation','audit_write'].includes(s)),
 'startup_receipt','runtime_approval','runtime_continuity','database_container','project_mounts','service_containers','volume_identity','metadata_helper','volume_metadata','project_network',
 'project_inputs','migration_inputs','operation_state','smoke_eligibility','operation_lock','smoke_receipt','sql_prepare','sql_execution','rollback_proof','smoke_finalize',
 'recovery_lock','recovery_identity','recovery_proof','recovery_finalize']
const catalogs={command:['command'],preflight:preflightStages,startup_preflight:preflightStages,startup_revalidation:preflightStages,startup:startupStages,
 fresh_smoke:freshStages,fresh_recovery:freshStages,fresh_inspect:freshStages,
 linux_developer:['command','invocation','local_state_permissions','frontend_config','runtime_preflight','runtime_receipts','state_directory','state_read','scenario_state','operation_lock','operation_intent','credentials','sql_prepare','sql_execution','operation_finalize']}
const failures=new WeakMap()
const errno=new Set(['EACCES','EPERM','ENOENT','ETIMEDOUT'])
const object=value=>value!==null&&(typeof value==='object'||typeof value==='function')
export function diagnosticStages(phase){if(!Object.hasOwn(catalogs,phase))throw Error('unknown_diagnostic_phase');return Object.freeze([...catalogs[phase]])}

export function createDiagnostics(phase='preflight') {
 if(!Object.hasOwn(catalogs,phase))throw Error('unknown_diagnostic_phase')
 const checks=Object.fromEntries(catalogs[phase].map(stage=>[stage,'not_reached']))
 const failed=(stage,error)=>{
  checks[stage]='failed'
  // Do not access message, stderr, cause, assertion values, getters or toJSON.
  const nativeCode=object(error)?Object.getOwnPropertyDescriptor(error,'code')?.value:undefined
  const code=stage.toUpperCase()+'_'+(errno.has(nativeCode)?nativeCode:'REJECTED')
  const thrown=object(error)?error:Error('safety_check_failed')
  // Preserve the innermost failure when startup wraps a preflight check.
  if(!failures.has(thrown))failures.set(thrown,JSON.stringify({result:'no_go',phase,stage,code,checks:{...checks}}))
  throw thrown
 }
 const known=stage=>{if(!Object.hasOwn(checks,stage))throw Error('unknown_diagnostic_stage')}
 return {
  check(stage,run) {
   known(stage)
   try{const value=run();checks[stage]='passed';return value}catch(error){return failed(stage,error)}
  },
  async checkAsync(stage,run) {
   known(stage)
   try{const value=await run();checks[stage]='passed';return value}catch(error){return failed(stage,error)}
  },
 }
}

export function formatFailure(error) {
 return (object(error)&&failures.get(error))||JSON.stringify({result:'no_go',phase:'command',stage:'command',code:'UNCLASSIFIED_FAILURE',checks:{command:'failed'}})
}
