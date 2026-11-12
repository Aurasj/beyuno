import {runIngress} from '../photo-ingress/runtime.mjs'
import {runGallery} from './gallery.mjs'
export async function routeApi(req,env,{ingress=runIngress,gallery=runGallery}={}){
  const url=new URL(req.url),path=url.pathname
  const reply=(code,status)=>new Response(JSON.stringify({code}),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
  if(url.origin!=='https://beyuno.example.invalid'||url.search)return reply('API_DENIED',403)
  const o=req.headers.get('origin')
  if(!(o===url.origin||(!o&&req.method==='GET'&&req.headers.get('sec-fetch-site')==='same-origin')))return reply('API_DENIED',403)
  if(path==='/api/private-photo/ingress/reserve'||/^\/api\/private-photo\/ingress\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/(?:complete|chunks\/[01]))?$/.test(path))return ingress(req,env)
  if(['/api/private-photo/status','/api/private-photo/gallery','/api/private-photo/self','/api/private-photo/peer','/api/private-photo/peer-gallery'].includes(path))return gallery(req,env)
  return reply('API_NOT_FOUND',404)
}
