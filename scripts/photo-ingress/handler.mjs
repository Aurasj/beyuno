// Fixed same-origin HTTP protocol; no operator/recovery route is exposed here.
import {CHUNK_BYTES} from './crypto.mjs'
const origin='https://beyuno.example.invalid'
async function body(req,max){
  const chunks=[];let count=0
  const declared=req.headers.get('content-length')
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>max))throw Error('INGRESS_BODY_LIMIT')
  try{
    if(!req.body)return Buffer.alloc(0)
    for await(const c of req.body){count+=c.length;if(count>max)throw Error('INGRESS_BODY_LIMIT');chunks.push(Buffer.from(c))}
    return Buffer.concat(chunks)
  }finally{for(const c of chunks)c.fill(0)}
}
export function createIngressHandler(protocol){
  return async req=>{
    const reply=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
    let input
    try{
      const url=new URL(req.url),token=req.headers.get('authorization')?.match(/^Bearer ([-A-Za-z0-9._~]{1,4096})$/)?.[1]
      const incomingOrigin=req.headers.get('origin')
      const admitted=incomingOrigin===origin||(!incomingOrigin&&req.method==='GET'&&req.headers.get('sec-fetch-site')==='same-origin')
      if(url.origin!==origin||url.search||url.hash||!token||!admitted)return reply({code:'INGRESS_REQUEST_REJECTED'},403)
      if(url.pathname==='/api/private-photo/ingress/reserve'&&req.method==='POST'){
        if(req.headers.get('content-type')!=='application/json')return reply({code:'INGRESS_INPUT_REJECTED'},400)
        input=await body(req,2048)
        return reply(await protocol.reserve(token,JSON.parse(input.toString('utf8'))))
      }
      const match=url.pathname.match(/^\/api\/private-photo\/ingress\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})(?:\/(chunks\/[01]|complete))?$/)
      if(!match)return reply({code:'INGRESS_ROUTE_REJECTED'},404)
      const [,id,command]=match
      if(command?.startsWith('chunks/')&&req.method==='PUT'){
        if(req.headers.get('content-type')!=='application/octet-stream')return reply({code:'INGRESS_INPUT_REJECTED'},400)
        await protocol.status(token,id) // Authenticate before buffering binary input.
        input=await body(req,CHUNK_BYTES)
        return reply(await protocol.chunk(token,id,Number(command.at(-1)),input))
      }
      if(req.body!==null)return reply({code:'INGRESS_INPUT_REJECTED'},400)
      if(command==='complete'&&req.method==='POST')return reply(await protocol.finalize(token,id,{signal:req.signal}))
      if(!command&&req.method==='GET')return reply(await protocol.status(token,id))
      if(!command&&req.method==='DELETE')return reply(await protocol.cancel(token,id))
      return reply({code:'INGRESS_ROUTE_REJECTED'},404)
    }catch(e){
      const codes=new Set(['INGRESS_BODY_LIMIT','INGRESS_INPUT_REJECTED','INGRESS_SESSION_REJECTED','INGRESS_SCOPE_REJECTED',
        'INGRESS_EXPIRED','INGRESS_BUSY','INGRESS_CONFLICT','INGRESS_CHUNK_REJECTED','INGRESS_TAMPERED','INGRESS_RATE_LIMIT',
        'INGRESS_CHUNK_UNCONFIRMED','INGRESS_PROCESSING_UNCONFIRMED','INGRESS_PROCESSING_REJECTED'])
      const code=codes.has(e.message)?e.message:'INGRESS_UNCONFIRMED'
      return reply({code},code==='INGRESS_BODY_LIMIT'?413:code==='INGRESS_RATE_LIMIT'?429:
        /SESSION|SCOPE/.test(code)?403:/BUSY|CONFLICT|EXPIRED/.test(code)?409:/UNCONFIRMED/.test(code)?503:422)
    }finally{input?.fill(0)}
  }
}
