import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {MAX_BYTES} from './limits.mjs'
// V8's heap bound does NOT cap libvips native memory. Pixel bounds, single
// concurrency and a killed child deadline are local safeguards, not an OS sandbox.
export function processPhoto(input,{signal,timeoutMs=8000}={}) {
  return new Promise((resolve,reject)=>{
    if(signal?.aborted) return reject(Error('processing_failed'))
    const child=spawn(process.execPath,['--max-old-space-size=128',fileURLToPath(new URL('./decoder-child.mjs',import.meta.url))],{
      windowsHide:true,stdio:['pipe','pipe','ignore'],env:{SystemRoot:process.env.SystemRoot??'',UV_THREADPOOL_SIZE:'1'},
    })
    const chunks=[];let size=0,failed=false
    const stop=()=>{failed=true;child.kill()}
    const timer=setTimeout(stop,timeoutMs)
    signal?.addEventListener('abort',stop,{once:true})
    child.stdin.on('error',stop)
    child.stdout.on('data',chunk=>{size+=chunk.length;if(size>MAX_BYTES)stop();else chunks.push(chunk)})
    child.once('error',()=>{failed=true})
    child.once('close',code=>{
      clearTimeout(timer);signal?.removeEventListener('abort',stop)
      if(failed||code!==0||size===0){for(const c of chunks)c.fill(0);reject(Error('processing_failed'))}
      else resolve(Buffer.concat(chunks))
    })
    child.stdin.end(input)
  })
}
