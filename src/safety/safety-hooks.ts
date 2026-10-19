import {useCallback,useEffect,useRef,useState} from 'react'
// Private data is cleared on refresh/failure. Requests are cancelled on navigation.
export function useSafetyResource<T>(load:(signal:AbortSignal)=>Promise<T>){
 const [data,setData]=useState<{loader:typeof load;value:T}|null>(null),[error,setError]=useState(false),[loading,setLoading]=useState(true)
 const epoch=useRef(0),request=useRef<AbortController|null>(null)
 const refresh=useCallback(async()=>{
  request.current?.abort();const abort=new AbortController();request.current=abort;const g=++epoch.current
  setData(null);setError(false);setLoading(true)
  try{const value=await load(abort.signal);if(g===epoch.current&&!abort.signal.aborted)setData({loader:load,value})}
  catch{if(g===epoch.current){setData(null);setError(true)}}
  finally{if(g===epoch.current)setLoading(false)}
 },[load])
 useEffect(()=>{
  const generation=epoch,active=request
  let mounted=true;queueMicrotask(()=>{if(mounted)void refresh()})
  const focus=()=>{if(document.visibilityState==='visible')void refresh()}
  window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus)
  return()=>{mounted=false;generation.current++;active.current?.abort();window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)}
 },[refresh])
 return{value:data?.loader===load?data.value:null,error,loading,refresh}
}
export function useSafetyAction(){
 const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false),[done,setDone]=useState(false)
 const request=useRef<AbortController|null>(null),mounted=useRef(false),intent=useRef<{payload:string;id:string}|null>(null)
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;request.current?.abort()}},[])
 async function run(payload:unknown,action:(id:string,signal:AbortSignal)=>Promise<void>){
  if(request.current)return false
  const signature=JSON.stringify(payload)
  if(intent.current?.payload!==signature)intent.current={payload:signature,id:crypto.randomUUID()}
  const abort=new AbortController();request.current=abort;setBusy(true);setFailed(false);setDone(false)
  try{await action(intent.current.id,abort.signal);if(mounted.current&&!abort.signal.aborted){setDone(true);return true}return false}
  catch{if(mounted.current)setFailed(true);return false}
  finally{request.current=null;if(mounted.current)setBusy(false)}
 }
 return{busy,failed,done,run}
}
