// Explicit CLI selection only. Never infer a backend from an arbitrary URL or port.
import {rejectOverrides} from '../linux-fresh/policy.mjs'
export const legacyPhotoTarget=Object.freeze({project:'dating-app',api:'http://127.0.0.1:55321'})
export const linuxPhotoTarget=Object.freeze({project:'beyuno-linux-fresh',api:'http://127.0.0.1:56321'})
export function validatePhotoTarget(target) {
  if(target!==legacyPhotoTarget&&target!==linuxPhotoTarget)throw Error('fixed_photo_target_required')
  return target
}
export function parsePhotoCommand(args) {
  if(args.length===1&&args[0]==='--local-photo-processing')return legacyPhotoTarget
  if(args.length===1&&['--fresh-synthetic-linux-photo-processing','--continued-linux-photo-processing'].includes(args[0]))return linuxPhotoTarget
  throw Error('explicit_photo_target_required')
}
export function rejectPhotoOverrides(env) {
  rejectOverrides(env)
  for(const key of Object.keys(env))if(env[key]!==undefined&&(
    /^(PHOTO_|VITE_PHOTO_)/.test(key)||
    /^(?:https?|all|no)_proxy$/i.test(key)||
    ['NODE_USE_ENV_PROXY','NODE_EXTRA_CA_CERTS','NODE_TLS_REJECT_UNAUTHORIZED'].includes(key)||
    key.startsWith('VITE_SUPABASE_')&&!['VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY'].includes(key)
  ))throw Error('photo_runtime_override_rejected')
}
