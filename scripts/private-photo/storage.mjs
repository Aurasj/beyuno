import {legacyPhotoTarget,validatePhotoTarget} from './targets.mjs'
import {storageTransport} from './storage-transport.mjs'
export function createPrivateStorage(key,request=fetch,target=legacyPhotoTarget){
  return storageTransport(validatePhotoTarget(target).api+'/storage/v1',{apikey:key,Authorization:`Bearer ${key}`},request)
}
export {createCloudPrivateStorage} from './storage-transport.mjs'
