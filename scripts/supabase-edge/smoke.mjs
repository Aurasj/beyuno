// Credential-free smoke wrappers. Never forward environment readers or enable
// business ports, even if a project already has privileged injected variables.
const cloud='https://exampleprojectrefabc.supabase.co'
const site='00000000-0000-4000-8000-000000000018'
const kinds=['matching','gallery','cleanup','push','privacy']
const reply=(code,status,extra={})=>Response.json({code,...extra},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
const inert={business_dispatch:'not_reached',sql:'not_reached',credential_reader:'not_called',activation:'hard_disabled'}
export function createEdgeSmoke(kind,{createHandler,runtime}){
 if(!kinds.includes(kind))throw Error('SMOKE_COMPONENT_REJECTED')
 const name='beyuno-smoke-'+kind
 // Supabase's gateway can rewrite the transport origin and strip /functions/v1.
 // These are PUBLIC, inert diagnostic paths, not browser authorization gates.
 // Component/project binding comes from this entry and the reviewed deploy target,
 // never from Host, Origin, Forwarded or X-Forwarded-* request headers.
 const paths=['/functions/v1/'+name,'/'+name]
 const handler=createHandler(kind,{get:()=>undefined})
 return async req=>{
  try{
   let url
   try{url=new URL(req.url)}catch{return reply('SMOKE_DENIED',403)}
   if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)return reply('SMOKE_DENIED',403)
   if(paths.some(path=>url.pathname===path+'/health')&&req.method==='GET'){
    const v=runtime();return reply('FREE_EDGE_SMOKE_READY',200,{...inert,component:kind,runtime:{deno:v.deno,v8:v.v8}})
   }
   if(!paths.includes(url.pathname)||!['GET','POST'].includes(req.method))return reply('SMOKE_NOT_FOUND',404)
   // Fixed internal request with no caller headers/body. The reviewed handler gets
   // only get:()=>undefined; no client input can supply a flag or credential.
   const mapped=new Request(cloud+'/functions/v1/beyuno-'+kind,{method:req.method})
   const result=await handler(mapped)
   if(result.status!==503||(await result.json()).code!=='EDGE_DISABLED')throw Error()
   return reply('EDGE_DISABLED',503,{...inert,component:kind})
  }catch{return reply('SMOKE_UNCONFIRMED',503,{business_dispatch:'not_reached'})}
 }
}
export function createSolverSmoke({createCompute,publicKey,version,runtime}){
 const path='/.netlify/functions/beyuno-solver'
 const disabled=createCompute(()=>undefined,{version,solve(){throw Error('SMOKE_COMPUTE_FORBIDDEN')}})
 // Only a fixed synthetic missing-signature request can reach this self-check.
 // There is no externally selectable enabled compute path or private signing key.
 let solveCalled=false
 const signatureCheck=createCompute(k=>({BEYUNO_SOLVER_COMPUTE_ENABLED:'owner-approved',BEYUNO_SOLVER_PUBLIC_KEY:JSON.stringify(publicKey)})[k],{version,solve(){solveCalled=true;throw Error('SMOKE_COMPUTE_FORBIDDEN')}})
 return async(req,context)=>{
  try{
   const url=new URL(req.url),id=context?.deploy?.id
   if(context?.site?.id!==site||context?.deploy?.published!==false||!/^[a-f0-9]{24}$/.test(id??'')
    ||url.origin!==`https://${id}--beyuno.netlify.invalid`||url.search||url.hash)return reply('SMOKE_NOT_DRAFT',403)
   if(url.pathname===path+'/health'&&req.method==='GET')return reply('FREE_SOLVER_SMOKE_READY',200,{...inert,runtime:runtime()})
   if(url.pathname===path+'/signature-rejection'&&req.method==='GET'){
    const r=await signatureCheck(new Request('https://beyuno.example.invalid'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}))
    if(r.status!==403||(await r.json()).code!=='SOLVER_DENIED'||solveCalled)throw Error()
    return reply('SOLVER_SIGNATURE_REJECTION_VERIFIED',200,{...inert,solver_dispatch:'not_reached'})
   }
   if(url.pathname!==path||!['GET','POST'].includes(req.method))return reply('SMOKE_NOT_FOUND',404)
   const r=await disabled(req)
   if(r.status!==503||(await r.json()).code!=='SOLVER_DISABLED')throw Error()
   return reply('SOLVER_DISABLED',503,{...inert,solver_dispatch:'not_reached'})
  }catch{return reply('SMOKE_UNCONFIRMED',503,{business_dispatch:'not_reached'})}
 }
}
