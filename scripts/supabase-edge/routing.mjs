// Trusted arguments are compiled into an entrypoint, never read from HTTP headers.
export const project='exampleprojectrefabc'
export const cloud='https://'+project+'.supabase.co'
export function normalizeHostedRequest(req,kind,deployment){
 if(deployment?.project!==project||deployment.component!==kind||Object.keys(deployment).sort().join(',')!=='component,project')throw Error('EDGE_DEPLOYMENT_REJECTED')
 const url=new URL(req.url),name='beyuno-'+kind
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('EDGE_REQUEST_REJECTED')
 const prefix=['/functions/v1/'+name,'/'+name].find(p=>url.pathname===p||url.pathname.startsWith(p+'/'))
 if(!prefix)throw Error('EDGE_REQUEST_REJECTED')
 const headers=new Headers(req.headers)
 for(const key of [...headers.keys()])if(key==='host'||key==='forwarded'||key.startsWith('x-forwarded-'))headers.delete(key)
 return new Request(cloud+'/functions/v1/'+name+url.pathname.slice(prefix.length),{method:req.method,headers,body:req.body,signal:req.signal,duplex:'half'})
}
