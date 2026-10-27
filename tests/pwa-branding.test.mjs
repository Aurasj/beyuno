// Offline asset integrity only. Never registers the service worker.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import sharp from 'sharp'
const manifest=JSON.parse(await readFile(new URL('../public/manifest.webmanifest',import.meta.url),'utf8'))
test('Dark Calm appearance preserves approved PWA identity, startup and optional standalone contract',async()=>{
 assert.equal(manifest.id,'/');assert.equal(manifest.start_url,'/app/today');assert.equal(manifest.scope,'/');assert.equal(manifest.display,'standalone')
 assert.equal(manifest.theme_color,'#0F1018');assert.equal(manifest.background_color,'#0F1018')
 assert.deepEqual(manifest.icons.map(i=>[i.src,i.sizes,i.type,i.purpose]),[['/pwa-192.png','192x192','image/png','any'],['/pwa-512.png','512x512','image/png','any'],['/pwa-maskable-512.png','512x512','image/png','maskable']])
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8')
 assert.match(html,/<meta name="theme-color" content="#0F1018"/);assert.match(html,/viewport-fit=cover/);assert.match(html,/href="\/apple-touch-icon.png"/)
})
test('all icon exports have exact dimensions and opaque Dark Calm backgrounds',async()=>{
 for(const [file,size] of [['pwa-192.png',192],['pwa-512.png',512],['pwa-maskable-512.png',512],['apple-touch-icon.png',180]]){
  const image=sharp(new URL('../public/'+file,import.meta.url).pathname),metadata=await image.metadata()
  assert.equal(metadata.width,size);assert.equal(metadata.height,size);assert.equal(metadata.format,'png')
  const {data,info}=await image.ensureAlpha().raw().toBuffer({resolveWithObject:true})
  assert.deepEqual([...data.subarray(0,4)],[15,16,24,255]);assert.equal(info.channels,4)
  for(let i=3;i<data.length;i+=4)assert.equal(data[i],255)
 }
})
test('maskable monogram and dot fit entirely inside the central 80% safe circle',async()=>{
 const {data,info}=await sharp(new URL('../public/pwa-maskable-512.png',import.meta.url).pathname).removeAlpha().raw().toBuffer({resolveWithObject:true})
 let ink=0,lavender=0
 for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++){
  const i=(y*info.width+x)*3,rgb=[...data.subarray(i,i+3)]
  if(rgb.join(',')==='15,16,24')continue
  ink++;if(rgb.join(',')==='169,148,234')lavender++
  assert.ok(Math.hypot(x-256,y-256)<512*.4,'All monogram pixels stay in safe zone')
 }
 assert.ok(ink>10000);assert.ok(lavender>1000)
})
test('favicon is a self-contained accessible vector; service worker still has no private-content cache',async()=>{
 const svg=await readFile(new URL('../public/favicon.svg',import.meta.url),'utf8')
 assert.match(svg,/<title[^>]*>Beyuno b\. monogram<\/title>/);assert.match(svg,/viewBox="0 0 512 512"/)
 assert.doesNotMatch(svg,/<script|<foreignObject|href=|url\(|<image|<text/)
 const sw=await readFile(new URL('../public/sw.js',import.meta.url),'utf8')
 assert.doesNotMatch(sw,/caches\.|addEventListener\(['"]fetch|importScripts|service_role/)
 assert.match(sw,/notificationclick/)
})
