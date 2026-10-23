// A viewing hint can only suppress this account's alerts. The RPC independently
// verifies current session and conversation eligibility; it grants no chat access.
export function startViewingLease(view: (tab:string,active:boolean)=>Promise<void>, eligible:()=>boolean,
 environment={visible:()=>document.visibilityState==='visible'&&document.hasFocus()&&navigator.onLine,
 subscribe:(fn:()=>void)=>{for(const event of ['focus','blur','online','offline'])window.addEventListener(event,fn);document.addEventListener('visibilitychange',fn);return()=>{for(const event of ['focus','blur','online','offline'])window.removeEventListener(event,fn);document.removeEventListener('visibilitychange',fn)}},
 every:(fn:()=>void)=>{const timer=setInterval(fn,15000);return()=>clearInterval(timer)},id:()=>crypto.randomUUID()}){
 const tab=environment.id();let stopped=false,pending=Promise.resolve()
 const tick=()=>{pending=pending.catch(()=>{}).then(async()=>{if(!stopped)await view(tab,environment.visible()&&eligible())}).catch(()=>{})}
 const unsubscribe=environment.subscribe(tick),cancel=environment.every(tick);tick()
 return()=>{stopped=true;unsubscribe();cancel();void pending.then(()=>view(tab,false)).catch(()=>{})}
}
