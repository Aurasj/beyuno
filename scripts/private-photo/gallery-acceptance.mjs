// OWNER-INVOKED only. Uses fresh scoped fixtures, never selected developer users.
import {spawn} from 'node:child_process'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {homedir} from 'node:os'
import {join} from 'node:path'
export function parseGalleryAcceptance(args){
 if(args.length!==2||args[0]!=='--local-synthetic-private-gallery'||args[1]!=='acceptance')throw Error('explicit_gallery_acceptance_required')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  parseGalleryAcceptance(process.argv.slice(2));if(process.env.NODE_ENV==='production')throw Error('development_only')
  const child=spawn(process.execPath,['--test',fileURLToPath(new URL('../../tests/private-photo-gallery.test.mjs',import.meta.url))],{windowsHide:true,stdio:'inherit',env:{...process.env,PHOTO_GALLERY_TEST:'1',PHOTO_BROWSER_TEST:'1',PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH??join(homedir(),'AppData','Local','ms-playwright')}})
  child.on('error',()=>{console.error('Local gallery acceptance could not start.');process.exitCode=1})
  child.on('close',code=>{process.exitCode=code??1})
 }catch{console.error('Explicit local synthetic gallery acceptance required.');process.exitCode=1}
}
