import {spawn} from 'node:child_process'
// Output is private in memory, bounded, and never forwarded to terminal/logs.
export function runChild(command,{input,timeoutMs,signal,spawnProcess=spawn}={}) {
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(Error('process_interrupted_cleanup_unconfirmed'));return}
  let output='',size=0,settled=false
  const child=spawnProcess(command.file,command.args,{cwd:command.cwd,env:command.env,stdio:['pipe','pipe','pipe']})
  const finish=(error)=>{
   if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort)
   if(error){child.kill('SIGTERM');reject(error)}else resolve(output)
  }
  const abort=()=>finish(Error('process_interrupted_cleanup_unconfirmed'))
  const timer=setTimeout(()=>finish(Error('process_timeout_cleanup_unconfirmed')),timeoutMs)
  signal?.addEventListener('abort',abort,{once:true})
  child.once('error',()=>finish(Error('process_failed_cleanup_unconfirmed')))
  child.stdout.on('data',d=>{size+=d.length;if(size>1024*1024)finish(Error('process_output_limit_cleanup_unconfirmed'));else output+=d})
  child.stderr.on('data',d=>{size+=d.length;if(size>1024*1024)finish(Error('process_output_limit_cleanup_unconfirmed'))})
  child.once('close',code=>finish(code===0?null:Error('process_failed_cleanup_unconfirmed')))
  child.stdin.on('error',()=>finish(Error('process_input_failed_cleanup_unconfirmed')))
  child.stdin.end(input)
 })
}
