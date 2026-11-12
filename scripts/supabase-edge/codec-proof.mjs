// Generated-input resource investigation only, never a production decoder.
// No format/orientation/framing equivalence is claimed or upload route enabled.
import {readFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
export async function probeCodecs(input,modules){
 if(!Buffer.isBuffer(input)||input.length>5000000||!input.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('PROOF_GENERATED_PNG_REQUIRED')
 const width=input.readUInt32BE(16),height=input.readUInt32BE(20)
 if(width<1||height<1||width>8192||height>8192||width*height>16000000)throw Error('PROOF_PIXEL_LIMIT')
 const start=performance.now(),cpu=process.cpuUsage(),stages=[]
 const checkpoint=name=>stages.push({name,elapsed_ms:performance.now()-start,rss_bytes:process.memoryUsage().rss})
 const png=await import(pathToFileURL(join(modules,'@jsquash/png/decode.js')))
 const resize=await import(pathToFileURL(join(modules,'@jsquash/resize/index.js')))
 const jpeg=await import(pathToFileURL(join(modules,'@jsquash/jpeg/encode.js')))
 await png.init(await readFile(join(modules,'@jsquash/png/codec/pkg/squoosh_png_bg.wasm')))
 await resize.initResize(await readFile(join(modules,'@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm')))
 await jpeg.init(await WebAssembly.compile(await readFile(join(modules,'@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm'))))
 let decoded=await png.default(input);checkpoint('decode')
 if(decoded.width!==width||decoded.height!==height)throw Error('PROOF_DIMENSIONS')
 const factor=Math.min(1,2048/width,2048/height)
 if(factor<1)decoded=await resize.default(decoded,{width:Math.round(width*factor),height:Math.round(height*factor),method:'lanczos3',fitMethod:'stretch'})
 checkpoint('resize')
 const pixels=decoded.data
 for(let i=0;i<pixels.length;i+=4){const alpha=pixels[i+3]/255;for(let c=0;c<3;c++)pixels[i+c]=Math.round(pixels[i+c]*alpha+255*(1-alpha));pixels[i+3]=255}
 const output=Buffer.from(await jpeg.default(decoded,{quality:85,progressive:false}));checkpoint('encode')
 const usage=process.cpuUsage(cpu)
 return {code:'CODEC_RESOURCE_PROOF_ONLY',input_bytes:input.length,width,height,output_bytes:output.length,
  elapsed_ms:performance.now()-start,cpu_ms:(usage.user+usage.system)/1000,rss_bytes:process.memoryUsage().rss,stages,equivalence:'not_established'}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const [modules,input]=process.argv.slice(2);console.log(JSON.stringify(await probeCodecs(await readFile(input),resolve(modules))))}
 catch{console.log(JSON.stringify({code:'CODEC_PROOF_REJECTED',equivalence:'not_established'}));process.exitCode=1}
}
