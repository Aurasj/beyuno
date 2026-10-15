import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import sharp from 'sharp'
import {loadConfigFromFile} from 'vite'
import {normalizePhoto,MAX_BYTES,MAX_PIXELS,MAX_DIMENSION} from '../scripts/private-photo/normalize.mjs'
import {processPhoto} from '../scripts/private-photo/processor.mjs'
import {authVerifier,localConfig,startPhotoService} from '../scripts/private-photo/service.mjs'
const origin='http://127.0.0.1:5173',url='http://127.0.0.1:55330/api/private-photo/process'
const make=()=>sharp({create:{width:32,height:24,channels:3,background:'#d59280'}})
async function serve(fn,options={}) {
  const server=await startPhotoService({verify:async token=>token==='synthetic'?'synthetic-owner':null,...options})
  try{await fn()}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
}
const send=(body,headers={},path=url)=>fetch(path,{method:'POST',headers:{Origin:origin,Authorization:'Bearer synthetic','Content-Type':'application/octet-stream',...headers},body,signal:AbortSignal.timeout(10000)})
for(const format of ['jpeg','png','webp'])test(`decodes ${format} into metadata-free JPEG`,async()=>{
  const output=await processPhoto(await make()[format]().toBuffer())
  const m=await sharp(output).metadata()
  assert.equal(m.format,'jpeg');assert.equal(m.width,32);assert.equal(m.height,24)
  for(const key of ['exif','icc','iptc','xmp'])assert.equal(m[key],undefined)
})
test('real EXIF/GPS, orientation and ICC are removed',async()=>{
  const input=await make().withMetadata({orientation:6}).withExifMerge({IFD0:{Artist:'SYNTHETIC',ImageDescription:'SYNTHETIC'},IFD3:{GPSLatitudeRef:'N',GPSLatitude:'1/1 2/1 3/1',GPSLongitudeRef:'E',GPSLongitude:'1/1 2/1 3/1'}}).jpeg().toBuffer()
  const before=await sharp(input).metadata();assert.ok(before.exif);assert.ok(before.icc)
  assert.ok(before.exif.includes(Buffer.from('SYNTHETIC')))
  const output=await processPhoto(input),after=await sharp(output).metadata()
  assert.equal(after.width,24);assert.equal(after.height,32)
  for(const key of ['exif','icc','iptc','xmp','orientation'])assert.equal(after[key],undefined)
  assert.equal(output.includes(Buffer.from('SYNTHETIC')),false)
})
test('original metadata GPS tag actually exists in test fixture',async()=>{
  const input=await make().withExif({IFD3:{GPSLatitudeRef:'N',GPSLatitude:'1/1 2/1 3/1'}}).jpeg().toBuffer()
  const {exif}=await sharp(input).metadata();assert.ok(exif)
  // EXIF TIFF GPS pointer tag 0x8825, endian-aware byte representation.
  assert.ok(exif.includes(Buffer.from([0x25,0x88]))||exif.includes(Buffer.from([0x88,0x25])))
  assert.equal((await sharp(await processPhoto(input)).metadata()).exif,undefined)
})
test('dimension cap rejects narrow huge images',async()=>{
  const input=await sharp({create:{width:MAX_DIMENSION+1,height:1,channels:3,background:'red'}}).png().toBuffer()
  await assert.rejects(processPhoto(input))
})
test('pixel cap rejects highly compressed decompression bomb',async()=>{
  const input=await sharp({create:{width:4001,height:4000,channels:3,background:'black'}}).png().toBuffer()
  assert.ok(input.length<MAX_BYTES);assert.ok(4001*4000>MAX_PIXELS);await assert.rejects(processPhoto(input))
})
test('output dimensions are bounded',async()=>{
  const input=await sharp({create:{width:3000,height:100,channels:3,background:'red'}}).webp().toBuffer()
  const m=await sharp(await processPhoto(input)).metadata();assert.equal(m.width,2048)
})
test('animated WebP rejected instead of silently taking first frame',async()=>{
  const raw=Buffer.concat([Buffer.alloc(16*16*3,0),Buffer.alloc(16*16*3,255)])
  const input=await sharp(raw,{raw:{width:16,height:32,channels:3,pageHeight:16}}).webp({delay:[100,100],loop:0}).toBuffer()
  assert.equal((await sharp(input).metadata()).pages,2)
  await assert.rejects(processPhoto(input))
})
test('oversized and empty input rejected',async()=>{
  await assert.rejects(normalizePhoto(Buffer.alloc(MAX_BYTES+1)));await assert.rejects(normalizePhoto(Buffer.alloc(0)))
})
test('unsupported SVG/GIF/TIFF rejected before decoding',async()=>{
  for(const b of [Buffer.from('<svg/>'),await make().gif().toBuffer(),await make().tiff().toBuffer()])await assert.rejects(processPhoto(b))
})
test('corrupt and truncated JPEG/PNG/WebP rejected',async()=>{
  for(const format of ['jpeg','png','webp']){
    const input=await make()[format]().toBuffer()
    await assert.rejects(processPhoto(input.subarray(0,Math.floor(input.length/2))))
    const corrupt=Buffer.from(input);corrupt.fill(0,12);await assert.rejects(processPhoto(corrupt))
  }
})
test('trailing non-image payload never survives normalization',async()=>{
  const output=await processPhoto(Buffer.concat([await make().jpeg().toBuffer(),Buffer.from('UNTRUSTED_TRAILING_PAYLOAD')]))
  assert.equal(output.includes(Buffer.from('UNTRUSTED_TRAILING_PAYLOAD')),false)
})
test('last-byte truncation of each format and invalid PNG CRC rejected',async()=>{
  for(const format of ['jpeg','png','webp']){
    const input=await make()[format]().toBuffer()
    for(const n of [1,2,8])await assert.rejects(processPhoto(input.subarray(0,-n)))
  }
  const png=await make().png().toBuffer();png[png.length-1]^=1
  await assert.rejects(processPhoto(png))
})
test('development proxy has only exact fixed-target route and rejects LAN clients',async()=>{
  const {config}=await loadConfigFromFile({command:'serve',mode:'development'},'vite.config.ts')
  assert.deepEqual(Object.keys(config.server.proxy),['^/api/private-photo/(process|self|status|gallery|peer-gallery|peer)$'])
  const proxy=config.server.proxy['^/api/private-photo/(process|self|status|gallery|peer-gallery|peer)$']
  assert.equal(proxy.target,'http://127.0.0.1:55330');assert.equal(proxy.changeOrigin,true)
  assert.equal(proxy.bypass({socket:{remoteAddress:'192.168.1.2'}}),false)
  assert.equal(proxy.bypass({socket:{remoteAddress:'127.0.0.1'}}),undefined)
  assert.deepEqual(config.preview.proxy,{})
})
test('adversarial magic-only inputs rejected',async()=>{
  for(const b of [Buffer.from([255,216,255]),Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('RIFF0000WEBP')])await assert.rejects(processPhoto(b))
})
test('child timeout and abort reject; next decode works',async()=>{
  const b=await make().png().toBuffer()
  await assert.rejects(processPhoto(b,{timeoutMs:1}))
  await assert.rejects(processPhoto(b,{signal:AbortSignal.abort()}))
  assert.ok((await processPhoto(b)).length)
})
test('local configuration rejects remote URLs and service credentials',()=>{
  assert.throws(()=>localConfig({VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fake'}))
  assert.throws(()=>localConfig({VITE_SUPABASE_URL:'http://127.0.0.1:55321',VITE_SUPABASE_PUBLISHABLE_KEY:'sb_secret_fake'}))
})
test('Auth verifies token against fixed local endpoint and fails closed',async()=>{
  let call
  const verify=authVerifier('synthetic-key',async(...args)=>{call=args;return {ok:true,json:async()=>({id:'00000000-0000-4000-8000-000000000001',role:'authenticated',is_anonymous:false,email_confirmed_at:'synthetic'})}})
  assert.ok(await verify('synthetic'));assert.equal(call[0],'http://127.0.0.1:55321/auth/v1/user');assert.equal(call[1].redirect,'error')
  assert.equal(await authVerifier('synthetic',async()=>{throw Error('private material')})('token'),null)
  assert.equal(await authVerifier('synthetic',async()=>({ok:false}))('token'),null)
  assert.equal(await authVerifier('synthetic',async()=>({ok:true,json:async()=>({id:'unknown',is_anonymous:true})}))('token'),null)
})
test('anonymous/invalid token rejected before processor',async()=>serve(async()=>{
  for(const Authorization of ['', 'Bearer invalid'])assert.equal((await send(Buffer.from('x'),{Authorization})).status,401)
},{process:()=>assert.fail('must not decode')}))
test('foreign origin, missing origin, forged host denied',async()=>serve(async()=>{
  for(const Origin of ['', 'https://example.invalid','http://192.168.1.2:5173'])assert.equal((await send('x',{Origin})).status,403)
  const status=await new Promise((resolve,reject)=>{
    const req=http.request(url,{method:'POST',headers:{Host:'example.invalid',Origin:origin}},r=>{r.resume();resolve(r.statusCode)})
    req.on('error',reject);req.end()
  });assert.equal(status,403)
}))
test('authenticated binary processing ignores MIME claims, no-store response',async()=>serve(async()=>{
  const r=await send(await make().png().toBuffer(),{'Content-Type':'image/jpeg'})
  assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(r.headers.get('access-control-allow-origin'),null)
  assert.equal((await sharp(Buffer.from(await r.arrayBuffer())).metadata()).format,'jpeg')
}))
test('ownership/path/query and delivery routes cannot be supplied',async()=>serve(async()=>{
  for(const suffix of ['?owner=other','?filename=other.jpg','/../peer','/self','?url=http://example.invalid'])assert.notEqual((await send('x',{},url+suffix)).status,200)
  assert.equal((await send(JSON.stringify({owner:'other',path:'../private'}),{'Content-Type':'application/json'})).status,415)
  assert.equal((await fetch(url.replace('/process','/peer'),{headers:{Origin:origin,Authorization:'Bearer synthetic'}})).status,404)
}))
test('oversize streaming request refused before decoding; service recovers',async()=>{
 let calls=0
 await serve(async()=>{
  const status=await new Promise((resolve,reject)=>{
    const req=http.request(url,{method:'POST',headers:{Origin:origin,Authorization:'Bearer synthetic','Content-Type':'application/octet-stream'}},r=>{r.resume();resolve(r.statusCode)})
    req.on('error',error=>error.code==='ECONNRESET'?resolve('connection_closed'):reject(error));for(let i=0;i<6;i++)req.write(Buffer.alloc(1_000_000));req.end()
  });assert.ok(status===413||status==='connection_closed');assert.equal(calls,0)
  assert.equal((await send('x')).status,200);assert.equal(calls,1)
 },{process:async()=>{calls++;return Buffer.from('synthetic')}})
})
test('revocation during processing hides output',async()=>{
  let calls=0
  await serve(async()=>assert.equal((await send(await make().png().toBuffer())).status,401),{verify:async()=>++calls===1?'synthetic':null})
})
test('single-flight busy rejection and recovery',async()=>{
  let release,entered
  const waiting=new Promise(r=>{entered=r})
  await serve(async()=>{
    const pending=send('x');await waiting
    assert.equal((await send('x')).status,429);release();assert.equal((await pending).status,200)
  },{process:async()=>{entered();await new Promise(r=>{release=r});return Buffer.from('synthetic')}})
})
test('global bounded attempt rate',async()=>serve(async()=>{
  for(let i=0;i<10;i++)assert.equal((await send('x',{Authorization:''})).status,401)
  assert.equal((await send('x')).status,429)
}))
test('processing failures are sanitized and next request succeeds',async()=>{
  let calls=0
  await serve(async()=>{
    const first=await send('x');assert.equal(first.status,422);assert.equal(await first.text(),'{"error":"photo_request_denied"}')
    assert.equal((await send('x')).status,200)
  },{process:async()=>{if(++calls===1)throw Error('private-token-or-path');return Buffer.from('synthetic')}})
})
test('approved port conflict fails instead of choosing another port',async()=>serve(async()=>{
  await assert.rejects(startPhotoService({verify:async()=>null}),e=>e.code==='EADDRINUSE')
}))
